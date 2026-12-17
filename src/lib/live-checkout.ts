import { db } from '@/lib/db';
import { isRecord } from '@/lib/dodo-events';

export async function saveLiveSession(sessionId: string, userId: string, productId: string) {
  if (!sessionId || sessionId.trim() !== sessionId) throw new Error('Missing Dodo session');
  const saved = await db.execute({
    sql: 'INSERT INTO live_checkout_sessions (session_id, user_id, product_id) VALUES (?, ?, ?)',
    args: [sessionId, userId, productId],
  });
  if (saved.rowsAffected !== 1) throw new Error('Checkout session unavailable');
}

export function requiresReconciliation() {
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
  return requiresReconciliation();
}
