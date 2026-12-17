import { db } from '@/lib/db';
import { isRecord } from '@/lib/dodo-events';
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
    if (pack) return requiresReconciliation(data.payment_id);
  }
  return requiresReconciliation(null);
}

async function requiresReconciliation(paymentId: unknown) {
  if (typeof paymentId === 'string' && /^[A-Za-z0-9_-]{1,256}$/.test(paymentId)) {
    await db.execute({
      sql: 'INSERT INTO pack_reviews (payment_id) VALUES (?) ON CONFLICT(payment_id) DO NOTHING',
      args: [paymentId],
    });
  }
  return new Response('Live payment requires reconciliation', { status: 422 });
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
  grant: { paymentId: string; userId: string; productId: string }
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
  return requiresReconciliation(grant.paymentId);
}
