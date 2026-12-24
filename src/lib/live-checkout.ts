import { db } from '@/lib/db';
import { isRecord } from '@/lib/dodo-events';
import { ping } from '@/lib/ping';
import { getTokensForProduct } from '@/lib/token-config';

export async function saveLiveSession(sessionId: string, userId: string, productId: string) {
  if (!sessionId || sessionId.trim() !== sessionId) throw new Error('Missing Dodo session');
  const saved = await db.execute({
    sql: 'INSERT INTO live_checkout_sessions (session_id, user_id, product_id) VALUES (?, ?, ?)',
    args: [sessionId, userId, productId],
  });
  if (saved.rowsAffected !== 1) throw new Error('Checkout session unavailable');
}

// Only called after authenticating a live payment.succeeded delivery.
// Never identify an account from metadata or email on a standalone link.
export async function holdPackPayment(data: unknown) {
  if (isRecord(data) && data.status === 'succeeded' && Array.isArray(data.product_cart)) {
    const pack = data.product_cart.some(
      (item) =>
        isRecord(item) &&
        typeof item.product_id === 'string' &&
        getTokensForProduct(item.product_id)
    );
    const sessionId =
      typeof data.checkout_session_id === 'string' ? data.checkout_session_id : null;
    if (!pack) {
      if (!sessionId) return held();
      const session = await db.execute({
        sql: 'SELECT 1 FROM live_checkout_sessions WHERE session_id=?',
        args: [sessionId],
      });
      if (!session.rows.length) return held();
    }
    return requiresReconciliation(data.payment_id, data.total_amount, data.currency, sessionId);
  }
  return held();
}

function held() {
  return new Response('Live payment requires reconciliation', { status: 422 });
}

export async function refundedHold(paymentId: string) {
  const result = await db.execute({
    sql: 'SELECT refunded_at FROM pack_reviews WHERE payment_id = ?',
    args: [paymentId],
  });
  return result.rows[0]?.refunded_at != null;
}

function positiveMinorUnits(total: unknown) {
  return typeof total === 'number' && Number.isSafeInteger(total) && total > 0 ? total : null;
}

async function requiresReconciliation(
  paymentId: unknown,
  total: unknown,
  currency: unknown,
  sessionId: string | null
) {
  if (typeof paymentId !== 'string' || !/^[A-Za-z0-9_-]{1,256}$/.test(paymentId)) return held();
  const result = await db.execute({
    sql: `INSERT INTO pack_reviews (payment_id, amount_minor, currency, alert_retry_at)
          SELECT ?, ?, ?, unixepoch()+30 WHERE NOT EXISTS (SELECT 1 FROM payments WHERE id=?)
          ON CONFLICT(payment_id) DO UPDATE SET alert_retry_at=excluded.alert_retry_at
          WHERE refunded_at IS NULL AND alert_retry_at<=unixepoch()
          RETURNING alert_retry_at`,
    args: [
      paymentId,
      positiveMinorUnits(total),
      typeof currency === 'string' && /^[A-Z]{3}$/.test(currency) ? currency : null,
      paymentId,
    ],
  });
  if (result.rows.length) {
    const sent = await ping('payment.unmatched', {
      level: 'error',
      title: 'Review uncredited RolePatch payment',
    }).catch(() => false);
    // A short lease suppresses concurrent retries but expires after an interrupted send.
    await db.execute({
      sql: 'UPDATE pack_reviews SET alert_retry_at=? WHERE payment_id=? AND alert_retry_at=?',
      args: [sent ? null : 0, paymentId, result.rows[0].alert_retry_at],
    });
    if (!sent) console.warn('rolepatch_pack_review_alert_unavailable');
  } else {
    const state = await db.execute({
      sql: `SELECT (SELECT refunded_at FROM pack_reviews WHERE payment_id=?) AS refunded,
              EXISTS(SELECT 1 FROM payments WHERE id=?
                AND (? IS NULL OR EXISTS(SELECT 1 FROM live_checkout_claims
                  WHERE session_id=? AND payment_id=?))) AS acknowledged`,
      args: [paymentId, paymentId, sessionId, sessionId, paymentId],
    });
    if (state.rows[0]?.refunded != null) return new Response('Already refunded');
    if (state.rows[0]?.acknowledged) return new Response('Already processed');
  }
  return held();
}

// Never initiate a refund here. The operator acts in Dodo. Only a signed,
// full reversal with matching totals can retire an uncredited payment.
export async function confirmHeldRefund(refund: {
  paymentId: string;
  amount: unknown;
  currency: unknown;
}) {
  const { paymentId, amount, currency } = refund;
  if (typeof amount !== 'number' || typeof currency !== 'string') return false;
  const result = await db.execute({
    sql: `UPDATE pack_reviews SET refunded_at=unixepoch()
          WHERE payment_id=? AND refunded_at IS NULL AND amount_minor=? AND currency=?
          AND NOT EXISTS (SELECT 1 FROM payments WHERE id=?)
          RETURNING refunded_at`,
    args: [paymentId, amount, currency, paymentId],
  });
  if (result.rows.length) return true;
  const existing = await db.execute({
    sql: 'SELECT refunded_at FROM pack_reviews WHERE payment_id=? AND amount_minor=? AND currency=?',
    args: [paymentId, amount, currency],
  });
  return existing.rows[0]?.refunded_at != null;
}

// A provider signature authenticates the event. Link metadata alone cannot
// establish a buyer. Only an app-created session can authorize a live grant.
export function liveSession(data: unknown) {
  if (!isRecord(data) || !isRecord(data.metadata) || data.metadata.rolepatch_mode !== 'live_mode')
    return null;
  const id = data.checkout_session_id;
  return typeof id === 'string' && id.length > 0 && id.trim() === id ? id : null;
}

export async function checkLiveClaim(
  sessionId: string,
  grant: {
    paymentId: string;
    userId: string;
    productId: string;
    totalAmount: number;
    currency: string;
  }
) {
  const result = await db.execute({
    sql: `SELECT c.payment_id FROM live_checkout_sessions s
          LEFT JOIN live_checkout_claims c ON c.session_id=s.session_id
          WHERE s.session_id=? AND s.user_id=? AND s.product_id=?`,
    args: [sessionId, grant.userId, grant.productId],
  });
  const row = result.rows[0];
  if (row?.payment_id === null) return null;
  if (row?.payment_id === grant.paymentId)
    return new Response('Already processed', { status: 200 });
  return requiresReconciliation(grant.paymentId, grant.totalAmount, grant.currency, sessionId);
}
