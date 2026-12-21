import { headers } from 'next/headers';
import { Webhook } from 'standardwebhooks';
import { v4 as uuid } from 'uuid';

import { db } from '@/lib/db';
import { isRecord, matchesCheckoutMode, parsePackPayment, parseRefund } from '@/lib/dodo-events';

import {
  checkLiveClaim,
  confirmHeldRefund,
  holdPackPayment,
  liveSession,
  refundedHold,
} from '@/lib/live-checkout';
import { getDodoMode } from '@/lib/token-config';

export async function POST(request: Request) {
  const headersList = await headers();
  const rawBody = await request.text();
  const webhookKey = process.env.DODO_PAYMENTS_WEBHOOK_KEY?.trim();
  if (!webhookKey || !getDodoMode(process.env.DODO_PAYMENTS_ENVIRONMENT)) {
    return new Response('Webhook not configured', { status: 503 });
  }

  // Verify webhook signature
  const webhookHeaders = {
    'webhook-id': headersList.get('webhook-id') ?? '',
    'webhook-signature': headersList.get('webhook-signature') ?? '',
    'webhook-timestamp': headersList.get('webhook-timestamp') ?? '',
  };

  try {
    const wh = new Webhook(webhookKey);
    wh.verify(rawBody, webhookHeaders);
  } catch {
    return new Response('Invalid signature', { status: 401 });
  }

  let payload: unknown;
  try {
    payload = JSON.parse(rawBody);
  } catch {
    return new Response('Invalid payload', { status: 400 });
  }
  if (!isRecord(payload) || typeof payload.type !== 'string')
    return new Response('Invalid payload', { status: 400 });
  const eventType = payload.type;

  if (eventType === 'payment.succeeded') {
    const grant = parsePackPayment(payload.data);
    const live = process.env.DODO_PAYMENTS_ENVIRONMENT === 'live_mode';
    const sessionId = live ? liveSession(payload.data) : null;
    if (live && (!sessionId || !grant)) return holdPackPayment(payload.data);
    if (!grant) return new Response('Invalid pack payment', { status: 400 });
    const { paymentId, productId, userId, totalAmount, currency, tokensToGrant } = grant;

    const paymentById = {
      sql: 'SELECT id FROM payments WHERE id = ?',
      args: [paymentId],
    };
    if (sessionId) {
      const decision = await checkLiveClaim(sessionId, grant);
      if (decision) return decision;
    } else if ((await db.execute(paymentById)).rows.length > 0) {
      return new Response('Already processed', { status: 200 });
    }

    // Record payment + credit tokens atomically in one D1 batch.
    try {
      await db.batch([
        {
          sql: `INSERT INTO payments (id, user_id, product_id, amount_cents, currency, tokens_granted, status, dodo_payload)
              VALUES (?, ?, ?, ?, ?, ?, 'completed', ?)`,
          args: [paymentId, userId, productId, totalAmount, currency, tokensToGrant, rawBody],
        },
        // A competing payment claiming the same checkout aborts this entire batch.
        ...(sessionId
          ? [
              {
                sql: 'INSERT INTO live_checkout_claims (session_id,payment_id) VALUES (?,?)',
                args: [sessionId, paymentId],
              },
            ]
          : []),
        {
          sql: `INSERT INTO token_balances (user_id, balance, total_purchased, total_used)
              VALUES (?, ?, ?, 0)
              ON CONFLICT(user_id) DO UPDATE SET
                balance = balance + ?,
                total_purchased = total_purchased + ?,
                updated_at = unixepoch()`,
          args: [userId, tokensToGrant, tokensToGrant, tokensToGrant, tokensToGrant],
        },
        {
          sql: `INSERT INTO token_transactions (id, user_id, amount, type, reference_id, balance_after)
              SELECT ?, ?, ?, 'purchase', ?, balance
              FROM token_balances
              WHERE user_id = ?`,
          args: [uuid(), userId, tokensToGrant, paymentId, userId],
        },
      ]);
    } catch (error) {
      // Another delivery may have committed after our initial read. The payment
      // primary key and D1 rollback protect the balance even in that race.
      const committed = await db.execute(paymentById);
      if (sessionId) {
        const decision = await checkLiveClaim(sessionId, grant);
        if (decision) return decision;
        if (await refundedHold(paymentId)) return new Response('Already refunded');
      }
      if (committed.rows.length === 0) throw error;
      // A matching live retry already returned above. The payment exists, but
      // it does not belong to this session. Never flag it as uncredited.
      if (sessionId) return new Response('Live payment requires reconciliation', { status: 422 });
      return new Response('Already processed', { status: 200 });
    }
  }

  if (eventType === 'refund.succeeded') {
    const refund = parseRefund(payload.data);
    if (!refund) return new Response('Invalid refund', { status: 400 });
    const { paymentId } = refund;
    if (refund.partial) {
      // There is no token proration policy. Leave this event unacknowledged
      // for reconciliation instead of revoking an entire pack.
      return new Response('Partial refund requires reconciliation', { status: 422 });
    }

    const payment = await db.execute({
      sql: `SELECT status, amount_cents, currency,
            json_extract(dodo_payload, '$.data.metadata.rolepatch_mode') AS checkout_mode
            FROM payments WHERE id = ?`,
      args: [paymentId],
    });
    const status = payment.rows[0]?.status;
    if (status === 'refunded') return new Response('Already processed', { status: 200 });
    if (status !== 'completed') {
      if (
        !payment.rows.length &&
        process.env.DODO_PAYMENTS_ENVIRONMENT === 'live_mode' &&
        (await confirmHeldRefund(refund))
      )
        return new Response('Held payment refunded');
      return new Response('Payment has not settled yet', { status: 503 });
    }

    const row = payment.rows[0];
    if (
      !matchesCheckoutMode(row.checkout_mode ?? undefined) ||
      (refund.amount != null && refund.amount !== row.amount_cents) ||
      (refund.currency != null && refund.currency !== row.currency)
    ) {
      return new Response('Refund requires reconciliation', { status: 422 });
    }

    // Recheck settlement inside the atomic batch. Concurrent deliveries that
    // saw the same completed payment must not debit the next pack.
    await db.batch([
      {
        sql: `INSERT INTO token_transactions (id, user_id, amount, type, reference_id, balance_after)
              SELECT ?, p.user_id, -MIN(b.balance, p.tokens_granted), 'refund', p.id,
                     MAX(0, b.balance - p.tokens_granted)
              FROM payments p JOIN token_balances b ON b.user_id = p.user_id
              WHERE p.id = ? AND p.status = 'completed'`,
        args: [uuid(), paymentId],
      },
      {
        sql: `UPDATE token_balances
              SET balance = MAX(0, balance - p.tokens_granted), updated_at = unixepoch()
              FROM payments p
              WHERE p.id = ? AND p.status = 'completed' AND token_balances.user_id = p.user_id`,
        args: [paymentId],
      },
      {
        sql: "UPDATE payments SET status = 'refunded' WHERE id = ? AND status = 'completed'",
        args: [paymentId],
      },
    ]);
  }

  return new Response('OK', { status: 200 });
}
