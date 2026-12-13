import { headers } from 'next/headers';
import { Webhook } from 'standardwebhooks';
import { v4 as uuid } from 'uuid';

import { db } from '@/lib/db';
import { getTokensForProduct } from '@/lib/token-config';

interface DodoWebhookPayload {
  type?: string;
  data?: {
    payment_id?: string;
    is_partial?: boolean;
    metadata?: { user_id?: string };
    total_amount?: number;
    currency?: string;
    product_cart?: Array<{ product_id?: string }>;
  };
}

export async function POST(request: Request) {
  const headersList = await headers();
  const rawBody = await request.text();
  const webhookKey = process.env.DODO_PAYMENTS_WEBHOOK_KEY?.trim();
  if (!webhookKey) {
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

  let payload: DodoWebhookPayload;
  try {
    payload = JSON.parse(rawBody) as DodoWebhookPayload;
  } catch {
    return new Response('Invalid payload', { status: 400 });
  }
  const eventType = payload.type ?? '';

  if (eventType === 'payment.succeeded') {
    const data = payload.data;
    const paymentId: string | undefined = data?.payment_id;
    const userId: string | undefined = data?.metadata?.user_id;
    const totalAmount: number = data?.total_amount ?? 0;
    const currency: string = data?.currency ?? 'USD';

    // Extract product_id from the cart (we only ever send 1 item)
    const productId: string | undefined = data?.product_cart?.[0]?.product_id;

    if (!userId || !productId || !paymentId) {
      return new Response('Missing required fields', { status: 400 });
    }

    const tokensToGrant = getTokensForProduct(productId);
    if (!tokensToGrant) {
      return new Response('Unknown product', { status: 400 });
    }

    const paymentById = {
      sql: 'SELECT id FROM payments WHERE id = ?',
      args: [paymentId],
    };
    const existing = await db.execute(paymentById);
    if (existing.rows.length > 0) {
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
      if (committed.rows.length === 0) throw error;
      return new Response('Already processed', { status: 200 });
    }
  }

  if (eventType === 'refund.succeeded') {
    const data = payload.data;
    const paymentId: string | undefined = data?.payment_id;

    if (!paymentId) {
      return new Response('Missing payment_id', { status: 400 });
    }

    if (data?.is_partial) {
      // There is no token proration policy. Leave this event unacknowledged
      // for reconciliation instead of revoking an entire pack.
      return new Response('Partial refund requires reconciliation', { status: 422 });
    }

    const payment = await db.execute({
      sql: 'SELECT status FROM payments WHERE id = ?',
      args: [paymentId],
    });
    const status = payment.rows[0]?.status;
    if (status === 'refunded') return new Response('Already processed', { status: 200 });
    if (status !== 'completed') {
      return new Response('Payment has not settled yet', { status: 503 });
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
