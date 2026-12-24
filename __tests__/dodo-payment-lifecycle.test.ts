// @vitest-environment node
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { Webhook } from 'standardwebhooks';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import { POST } from '@/app/api/webhook/dodo-payments/route';
import PricingPage from '@/app/pricing/page';
import { getCurrentUserId } from '@/lib/auth-utils';
import { db } from '@/lib/db';

const { DatabaseSync } = createRequire(import.meta.url)('node:sqlite');
const signingKey = Buffer.from('local-dodo-test-fixture').toString('base64');
let sql: InstanceType<typeof DatabaseSync>;
const alert = vi.hoisted(() => vi.fn());
vi.mock('@/lib/ping', () => ({ ping: alert }));
const headers = vi.hoisted(() => vi.fn());

vi.mock('@/lib/auth-utils', () => ({ getCurrentUserId: vi.fn() }));
vi.mock('@/components/public-pricing-view', () => ({ PublicPricingView: () => null }));
vi.mock('next/headers', () => ({ headers }));
vi.mock('@/lib/db', () => ({ db: { execute: vi.fn(), batch: vi.fn() } }));

beforeEach(() => {
  alert.mockReset().mockResolvedValue(true);
  vi.stubEnv('DODO_PAYMENTS_WEBHOOK_KEY', signingKey);
  vi.stubEnv('DODO_PAYMENTS_ENVIRONMENT', 'test_mode');
  vi.stubEnv('DODO_PRODUCT_PRO', 'pro-test');
  vi.stubEnv('DODO_PRODUCT_BULK', 'bulk-test');
  vi.stubEnv('DODO_PRODUCT_STARTER', 'starter-test');
  sql = new DatabaseSync(':memory:');
  sql.exec(readFileSync('migrations/0001_initial_schema.sql', 'utf8'));
  sql.exec("INSERT INTO users (id, email) VALUES ('buyer', 'buyer@example.com')");
  sql.exec("INSERT INTO token_balances (user_id, balance) VALUES ('buyer', 17)");
  sql.exec(readFileSync('migrations/0008_live_checkout_sessions.sql', 'utf8'));
  sql.exec(readFileSync('migrations/0009_pack_reviews.sql', 'utf8'));
  sql.exec(readFileSync('migrations/0010_pack_alert_retry.sql', 'utf8'));
  sql.exec(
    "INSERT INTO live_checkout_sessions(session_id,user_id,product_id) VALUES ('session-1','buyer','starter-test')"
  );
  vi.mocked(db.execute).mockImplementation(async (statement) => {
    if (typeof statement === 'string') throw new Error('Expected bound SQL');
    const rows = sql.prepare(statement.sql).all(...(statement.args ?? []));
    return { rows, columns: [], rowsAffected: 0, lastInsertRowid: null };
  });
  vi.mocked(db.batch).mockImplementation(async (statements) => {
    sql.exec('BEGIN');
    try {
      for (const statement of statements) {
        if (typeof statement === 'string') throw new Error('Expected bound SQL');
        sql.prepare(statement.sql).run(...(statement.args ?? []));
      }
      sql.exec('COMMIT');
      return [];
    } catch (error) {
      sql.exec('ROLLBACK');
      throw error;
    }
  });
});

afterEach(() => {
  sql.close();
  vi.unstubAllEnvs();
});

function deliver(type: string, extra: Record<string, unknown> = {}) {
  const body = JSON.stringify({
    type,
    business_id: 'bus_fixture',
    timestamp: new Date().toISOString(),
    data: {
      payment_id: 'payment-1',
      status: 'succeeded',
      currency: 'USD',
      ...(type === 'refund.succeeded'
        ? {
            payload_type: 'Refund',
            refund_id: 'ref_fixture',
            is_partial: false,
            amount: 500,
            metadata: {},
          }
        : {
            payload_type: 'Payment',
            metadata: { user_id: 'buyer', rolepatch_mode: 'test_mode' },
            product_cart: [{ product_id: 'starter-test', quantity: 1 }],
            total_amount: 500,
          }),
      ...extra,
    },
  });
  const time = new Date();
  const requestHeaders = new Headers();
  requestHeaders.set('webhook-id', 'test-delivery');
  requestHeaders.set('webhook-timestamp', String(Math.floor(time.getTime() / 1000)));
  requestHeaders.set(
    'webhook-signature',
    new Webhook(signingKey).sign('test-delivery', time, body)
  );
  headers.mockResolvedValueOnce(requestHeaders);
  return POST(
    new Request('https://rolepatch.com/api/webhook/dodo-payments', { method: 'POST', body })
  );
}

function balance() {
  return sql.prepare("SELECT balance FROM token_balances WHERE user_id = 'buyer'").get().balance;
}

it('credits a concurrent purchase retry exactly once', async () => {
  const paid = await Promise.all([deliver('payment.succeeded'), deliver('payment.succeeded')]);
  expect(paid.map((response) => response.status)).toEqual([200, 200]);
  expect(balance()).toBe(27);
});

it('revokes only one pack when two refund handlers read the same completed payment', async () => {
  await deliver('payment.succeeded');
  const refunded = await Promise.all([deliver('refund.succeeded'), deliver('refund.succeeded')]);
  expect(refunded.map((response) => response.status)).toEqual([200, 200]);
  expect((await deliver('payment.succeeded')).status).toBe(200);
  expect(balance()).toBe(17);
  expect(
    sql.prepare('SELECT type, amount, balance_after FROM token_transactions ORDER BY rowid').all()
  ).toEqual([
    { type: 'purchase', amount: 10, balance_after: 27 },
    { type: 'refund', amount: -10, balance_after: 17 },
  ]);
});

it('asks the provider to retry a refund that precedes settlement', async () => {
  expect((await deliver('refund.succeeded')).status).toBe(503);
  await deliver('payment.succeeded');
  expect((await deliver('refund.succeeded')).status).toBe(200);
  expect(balance()).toBe(17);
});

it('rolls back a failed refund and records only the amount actually revoked on retry', async () => {
  await deliver('payment.succeeded');
  sql.exec('UPDATE token_balances SET balance = 2');
  sql.exec(
    "CREATE TRIGGER fail_status BEFORE UPDATE ON payments BEGIN SELECT RAISE(ABORT, 'fixture failure'); END"
  );
  await expect(deliver('refund.succeeded')).rejects.toThrow('fixture failure');
  expect(balance()).toBe(2);
  sql.exec('DROP TRIGGER fail_status');
  await deliver('refund.succeeded');
  expect(balance()).toBe(0);
  expect(sql.prepare("SELECT amount FROM token_transactions WHERE type = 'refund'").all()).toEqual([
    { amount: -2 },
  ]);
});

it('keeps the full pack intact for manual reconciliation of a partial refund', async () => {
  await deliver('payment.succeeded');
  expect((await deliver('refund.succeeded', { is_partial: true, amount: 100 })).status).toBe(422);
  expect(balance()).toBe(27);
});

it('keeps signatures and grants separate for two simultaneous payments', async () => {
  const responses = await Promise.all([
    deliver('payment.succeeded'),
    deliver('payment.succeeded', { payment_id: 'payment-2' }),
  ]);
  expect(responses.map((response) => response.status)).toEqual([200, 200]);
  expect(balance()).toBe(37);
});

const starter = { product_id: 'starter-test', quantity: 1 };
it.each([
  { product_cart: [starter, { product_id: 'pro-test', quantity: 1 }] },
  { product_cart: [starter, starter] },
  { product_cart: { 0: starter } },
  { product_cart: [{ product_id: 'starter-test' }] },
  { product_cart: [{ ...starter, quantity: 0 }] },
  { product_cart: [{ ...starter, quantity: 2 }] },
  { product_cart: [{ ...starter, quantity: '1' }] },
  { status: 'failed' },
  { payload_type: 'Refund' },
  { payment_id: '   ' },
  { metadata: { user_id: 'buyer', rolepatch_mode: 'live_mode' } },
  { currency: undefined },
  { currency: 'ZZZ' },
  { total_amount: undefined },
  { total_amount: '500' },
  { total_amount: 0 },
  { total_amount: 0.5 },
  { total_amount: -1 },
  { total_amount: Number.MAX_SAFE_INTEGER + 1 },
])('rejects invalid signed payment %# without changing the ledger', async (changes) => {
  const response = await deliver('payment.succeeded', changes);
  expect(response.status).toBe(400);
  expect(balance()).toBe(17);
  expect(sql.prepare('SELECT id FROM payments').all()).toEqual([]);
});

it('rejects ambiguous pack mappings', async () => {
  vi.stubEnv('DODO_PRODUCT_PRO', ' starter-test ');
  expect((await deliver('payment.succeeded')).status).toBe(400);
  expect(balance()).toBe(17);
});

it.each([
  { currency: 'USD', total_amount: 350, discount_id: 'disc_1' },
  { currency: 'USD', total_amount: 0, discounts: [{ discount_id: 'disc_2', amount: 500 }] },
  { currency: 'USD', total_amount: 550, tax: 50 },
  { currency: 'JPY', total_amount: 760 },
  { currency: 'KWD', total_amount: 1530 },
])('records the actual charged minor units for %#', async (changes) => {
  expect((await deliver('payment.succeeded', changes)).status).toBe(200);
  expect(sql.prepare('SELECT amount_cents, currency FROM payments').get()).toEqual({
    amount_cents: changes.total_amount,
    currency: changes.currency,
  });
  expect(balance()).toBe(27);
  expect(
    (
      await deliver('refund.succeeded', {
        amount: changes.total_amount,
        currency: changes.currency,
      })
    ).status
  ).toBe(200);
  expect(balance()).toBe(17);
});

it('continues to fulfil a legacy sandbox checkout and a full refund with nullable amounts', async () => {
  expect((await deliver('payment.succeeded', { metadata: { user_id: 'buyer' } })).status).toBe(200);
  expect(balance()).toBe(27);
  expect((await deliver('refund.succeeded', { amount: null, currency: null })).status).toBe(200);
  expect(balance()).toBe(17);
});

it.each([
  { is_partial: undefined },
  { is_partial: 'false' },
  { refund_id: undefined },
  { metadata: { rolepatch_mode: 'live_mode' } },
  { status: 'pending' },
  { amount: 100 },
  { currency: 'EUR' },
  { payload_type: 'Payment' },
])('does not revoke a pack on an inconsistent refund %#', async (changes) => {
  await deliver('payment.succeeded');
  expect((await deliver('refund.succeeded', changes)).status).toBeGreaterThanOrEqual(400);
  expect(balance()).toBe(27);
  expect(sql.prepare('SELECT status FROM payments').get()).toEqual({ status: 'completed' });
});

it('rejects a refund when the configured mode no longer matches the original checkout', async () => {
  await deliver('payment.succeeded');
  vi.stubEnv('DODO_PAYMENTS_ENVIRONMENT', 'live_mode');
  expect((await deliver('refund.succeeded')).status).toBe(422);
  expect(balance()).toBe(27);
});

it('accepts new live-mode orders and rejects their replay into a test environment', async () => {
  vi.stubEnv('DODO_PAYMENTS_ENVIRONMENT', 'live_mode');
  const metadata = { user_id: 'buyer', rolepatch_mode: 'live_mode' };
  expect(
    (await deliver('payment.succeeded', { metadata, checkout_session_id: 'session-1' })).status
  ).toBe(200);
  vi.stubEnv('DODO_PAYMENTS_ENVIRONMENT', 'test_mode');
  expect(
    (await deliver('payment.succeeded', { metadata, checkout_session_id: 'session-1' })).status
  ).toBe(400);
  expect(balance()).toBe(27);
});

it.each([undefined, 'production'])(
  'retries both marked and legacy orders when mode is %s',
  async (mode) => {
    vi.stubEnv('DODO_PAYMENTS_ENVIRONMENT', mode);
    expect((await deliver('payment.succeeded')).status).toBe(503);
    expect((await deliver('payment.succeeded', { metadata: { user_id: 'buyer' } })).status).toBe(
      503
    );
    expect(balance()).toBe(17);
    vi.stubEnv('DODO_PAYMENTS_ENVIRONMENT', 'test_mode');
    expect((await deliver('payment.succeeded', { metadata: { user_id: 'buyer' } })).status).toBe(
      200
    );
    expect(balance()).toBe(27);
  }
);

it('confirms only the signed-in buyer’s exact settled payment, even across delayed returns', async () => {
  async function pricing(params: Record<string, string | string[]>) {
    return (await PricingPage({ searchParams: Promise.resolve(params) })).props;
  }
  vi.mocked(getCurrentUserId).mockResolvedValue('buyer');
  await deliver('payment.succeeded');
  const query = { payment_id: 'pay_next', status: 'succeeded' };
  vi.mocked(db.execute).mockClear();
  expect(await pricing(query)).toMatchObject({
    balance: 27,
    payment: { state: 'pending', paymentId: 'pay_next' },
  });
  expect(db.execute).toHaveBeenCalledTimes(1);
  await deliver('payment.succeeded', { payment_id: 'pay_next' });
  sql.exec('UPDATE payments SET created_at = unixepoch() - 600');
  expect(await pricing(query)).toMatchObject({ balance: 37, payment: { state: 'completed' } });
  expect((await pricing({ success: 'true' })).payment).toBeUndefined();
  expect((await pricing({ payment_id: ['pay_next', 'pay_other'] })).payment).toBeUndefined();
  vi.mocked(getCurrentUserId).mockResolvedValue('not-synced');
  expect(await pricing(query)).toEqual({
    balance: null,
    payment: { state: 'pending', paymentId: 'pay_next' },
  });
  vi.mocked(getCurrentUserId).mockResolvedValue('other');
  sql.exec("INSERT INTO users (id, email) VALUES ('other', 'other@example.com')");
  sql.exec("INSERT INTO token_balances (user_id, balance) VALUES ('other', 3)");
  expect(await pricing(query)).toEqual({
    balance: 3,
    payment: { state: 'pending', paymentId: 'pay_next' },
  });
  expect(await pricing({ payment_id: 'pay_unknown', status: 'failed' })).toEqual({
    balance: 3,
    payment: { state: 'unconfirmed', paymentId: 'pay_unknown' },
  });
  vi.mocked(getCurrentUserId).mockResolvedValue(null);
  vi.mocked(db.execute).mockClear();
  expect(await pricing(query)).toEqual({
    balance: 0,
    payment: { state: 'sign-in', paymentId: 'pay_next', unconfirmed: false },
  });
  expect(await pricing({ payment_id: 'pay_next', status: 'cancelled' })).toMatchObject({
    payment: { state: 'sign-in', unconfirmed: true },
  });
  expect(db.execute).not.toHaveBeenCalled();
  vi.mocked(getCurrentUserId).mockResolvedValue('buyer');
  await deliver('refund.succeeded', { payment_id: 'pay_next' });
  expect(await pricing(query)).toMatchObject({ balance: 27, payment: { state: 'refunded' } });
});

it('settles and reverses signed in-flight orders while new live checkout is paused', async () => {
  vi.stubEnv('DODO_PAYMENTS_ENVIRONMENT', 'live_mode');
  vi.stubEnv('DODO_LIVE_CHECKOUT_ENABLED', 'false');
  const metadata = { user_id: 'buyer', rolepatch_mode: 'live_mode' };
  for (let i = 0; i < 2; i++) {
    expect(
      (await deliver('payment.succeeded', { metadata, checkout_session_id: 'session-1' })).status
    ).toBe(200);
    expect(balance()).toBe(27);
  }
  for (let i = 0; i < 2; i++) {
    expect((await deliver('refund.succeeded')).status).toBe(200);
    expect(balance()).toBe(17);
  }
});

const marked = { user_id: 'buyer', rolepatch_mode: 'live_mode' };
it.each([
  { metadata: {} },
  { metadata: { user_id: 'buyer' }, checkout_session_id: 'session-1' },
  { metadata: marked },
  { metadata: { user_id: 'buyer' } },
  { metadata: marked, checkout_session_id: 'unknown' },
  {
    metadata: marked,
    checkout_session_id: 'session-1',
    product_cart: [{ product_id: 'pro-test', quantity: 1 }],
  },
  { metadata: { ...marked, user_id: 'other' }, checkout_session_id: 'session-1' },
])('holds unbound live payments for reconciliation without granting tokens %#', async (extra) => {
  vi.stubEnv('DODO_PAYMENTS_ENVIRONMENT', 'live_mode');
  vi.mocked(db.batch).mockClear();
  const result = await deliver('payment.succeeded', extra);
  expect(result.status).toBe(422);
  expect(await result.text()).toContain('reconciliation');
  expect(balance()).toBe(17);
  expect(vi.mocked(db.batch)).not.toHaveBeenCalled();
});

it('allows only one live payment per checkout even under concurrent deliveries', async () => {
  vi.stubEnv('DODO_PAYMENTS_ENVIRONMENT', 'live_mode');
  const order = { metadata: marked, checkout_session_id: 'session-1' };
  const responses = await Promise.all(
    ['a', 'b'].map((payment_id) => deliver('payment.succeeded', { ...order, payment_id }))
  );
  expect(responses.map((r) => r.status).sort()).toEqual([200, 422]);
  expect(pending()).toHaveLength(1);
  expect(balance()).toBe(27);
  expect(sql.prepare('SELECT count(*) AS n FROM payments').get().n).toBe(1);
  expect(sql.prepare('SELECT count(*) AS n FROM live_checkout_claims').get().n).toBe(1);
});

it('resolves concurrent live retries with only the session lookups', async () => {
  vi.stubEnv('DODO_PAYMENTS_ENVIRONMENT', 'live_mode');
  const order = { metadata: marked, checkout_session_id: 'session-1' };
  vi.mocked(db.execute).mockClear();
  vi.mocked(db.batch).mockClear();
  const responses = await Promise.all([
    deliver('payment.succeeded', order),
    deliver('payment.succeeded', order),
  ]);
  expect(responses.map((r) => r.status)).toEqual([200, 200]);
  expect(db.batch).toHaveBeenCalledTimes(2);
  expect(db.execute).toHaveBeenCalledTimes(3);
  expect(balance()).toBe(27);
});

it('bounds settlement work and never repeats a live credit batch on retry', async () => {
  vi.stubEnv('DODO_PAYMENTS_ENVIRONMENT', 'live_mode');
  const order = { metadata: marked, checkout_session_id: 'session-1' };
  vi.mocked(db.execute).mockClear();
  vi.mocked(db.batch).mockClear();
  expect((await deliver('payment.succeeded', order)).status).toBe(200);
  expect(db.execute).toHaveBeenCalledOnce();
  expect(db.batch).toHaveBeenCalledOnce();
  expect(vi.mocked(db.batch).mock.calls[0][0]).toHaveLength(4);
  const query = vi.mocked(db.execute).mock.calls[0][0];
  if (typeof query === 'string') throw new Error('Expected session lookup');
  const plan = sql.prepare(`EXPLAIN QUERY PLAN ${query.sql}`).all(...(query.args ?? []));
  expect(plan.map((r) => r.detail)).toEqual([
    expect.stringContaining('SEARCH s USING PRIMARY KEY'),
    expect.stringContaining('SEARCH c USING PRIMARY KEY'),
  ]);
  expect((await deliver('payment.succeeded', order)).status).toBe(200);
  expect(db.execute).toHaveBeenCalledTimes(2);
  expect(db.batch).toHaveBeenCalledOnce();
  expect(balance()).toBe(27);
});

it('rolls back a session claim with a failed credit and allows redelivery', async () => {
  vi.stubEnv('DODO_PAYMENTS_ENVIRONMENT', 'live_mode');
  const order = { metadata: marked, checkout_session_id: 'session-1' };
  sql.exec(
    "CREATE TRIGGER fail_credit BEFORE INSERT ON token_transactions BEGIN SELECT RAISE(ABORT, 'fixture failure'); END"
  );
  await expect(deliver('payment.succeeded', order)).rejects.toThrow('fixture failure');
  expect(balance()).toBe(17);
  expect(sql.prepare('SELECT count(*) AS n FROM live_checkout_claims').get().n).toBe(0);
  sql.exec('DROP TRIGGER fail_credit');
  expect((await deliver('payment.succeeded', order)).status).toBe(200);
  expect(balance()).toBe(27);
});

function pending() {
  return sql.prepare('SELECT payment_id FROM pending_pack_reviews').all();
}

it('records one private review for a paid direct link across signed retries', async () => {
  vi.stubEnv('DODO_PAYMENTS_ENVIRONMENT', 'live_mode');
  const order = {
    metadata: {},
    payment_id: 'pay_direct',
    customer: { email: 'private@example.com' },
  };
  vi.mocked(db.execute).mockClear();
  for (let i = 0; i < 2; i++) {
    expect((await deliver('payment.succeeded', order)).status).toBe(422);
    expect(sql.prepare('SELECT changes() AS n').get().n).toBe(i === 0 ? 1 : 0);
  }
  // Claim plus delivery receipt, then one no-op conflict and one state read on replay.
  expect(db.execute).toHaveBeenCalledTimes(4);
  expect(alert.mock.calls).toEqual([
    ['payment.unmatched', { level: 'error', title: 'Review uncredited RolePatch payment' }],
  ]);
  expect(pending()).toEqual([{ payment_id: 'pay_direct' }]);
  const record = sql.prepare('SELECT * FROM pack_reviews').get();
  expect(record.alert_retry_at).toBeNull();
  expect(Object.keys(record).sort()).toEqual([
    'alert_retry_at',
    'amount_minor',
    'currency',
    'first_seen',
    'payment_id',
    'refunded_at',
  ]);
  expect(record.refunded_at).toBeNull();
  expect(balance()).toBe(17);
  expect((await deliver('refund.succeeded', { payment_id: 'pay_direct' })).status).toBe(200);
  expect((await deliver('payment.succeeded', order)).status).toBe(200);
  expect(pending()).toEqual([]);
});

it('never queues unrelated products, invalid IDs or unsuccessful orders', async () => {
  vi.stubEnv('DODO_PAYMENTS_ENVIRONMENT', 'live_mode');
  vi.mocked(db.execute).mockClear();
  for (const extra of [
    { product_cart: [{ product_id: 'other', quantity: 1 }] },
    { payment_id: '' },
    { status: 'failed' },
    { payment_id: 'x'.repeat(257) },
  ]) {
    expect((await deliver('payment.succeeded', { metadata: {}, ...extra })).status).toBe(422);
  }
  expect(db.execute).not.toHaveBeenCalled();
  expect(pending()).toEqual([]);
});

it('keeps a held session visible until a matching credit commits', async () => {
  vi.stubEnv('DODO_PAYMENTS_ENVIRONMENT', 'live_mode');
  const order = { metadata: marked, checkout_session_id: 'missing' };
  expect((await deliver('payment.succeeded', order)).status).toBe(422);
  expect(pending()).toEqual([{ payment_id: 'payment-1' }]);
  sql.exec(
    "INSERT INTO live_checkout_sessions VALUES('missing','buyer','starter-test',unixepoch())"
  );
  expect((await deliver('payment.succeeded', order)).status).toBe(200);
  expect(pending()).toEqual([]);
  expect(balance()).toBe(27);
});

it('records a known pack in a mixed cart but never grants the cart', async () => {
  vi.stubEnv('DODO_PAYMENTS_ENVIRONMENT', 'live_mode');
  const product_cart = [
    { product_id: 'unrelated', quantity: 1 },
    { product_id: 'pro-test', quantity: 2 },
  ];
  expect((await deliver('payment.succeeded', { metadata: {}, product_cart })).status).toBe(422);
  expect(pending()).toEqual([{ payment_id: 'payment-1' }]);
  expect(balance()).toBe(17);
});

it('does not acknowledge a failed review write and accepts redelivery for review', async () => {
  vi.stubEnv('DODO_PAYMENTS_ENVIRONMENT', 'live_mode');
  vi.mocked(db.execute).mockRejectedValueOnce(new Error('write unavailable'));
  await expect(deliver('payment.succeeded', { metadata: {} })).rejects.toThrow('write unavailable');
  expect(pending()).toEqual([]);
  expect((await deliver('payment.succeeded', { metadata: {} })).status).toBe(422);
  expect(pending()).toHaveLength(1);
  expect(balance()).toBe(17);
});

it('lists the oldest holds via the open index without scanning closed reviews', () => {
  const plan = sql
    .prepare(
      'EXPLAIN QUERY PLAN SELECT payment_id FROM pending_pack_reviews ORDER BY first_seen, payment_id LIMIT 50'
    )
    .all();
  expect(plan.map((row) => row.detail)).toContainEqual(
    expect.stringContaining('open_pack_reviews')
  );
});

it('does not credit a refunded hold even if the matching session appears later', async () => {
  vi.stubEnv('DODO_PAYMENTS_ENVIRONMENT', 'live_mode');
  const order = { metadata: marked, checkout_session_id: 'late' };
  expect((await deliver('payment.succeeded', order)).status).toBe(422);
  expect((await deliver('refund.succeeded')).status).toBe(200);
  sql.exec("INSERT INTO live_checkout_sessions VALUES('late','buyer','starter-test',unixepoch())");
  await deliver('payment.succeeded', order);
  expect(balance()).toBe(17);
  expect(sql.prepare('SELECT COUNT(*) AS n FROM payments').get().n).toBe(0);
  expect((await deliver('refund.succeeded')).status).toBe(200);
  expect(pending()).toEqual([]);
});

it.each([
  { amount: 100 },
  { currency: 'EUR' },
  { amount: undefined },
  { currency: undefined },
  { is_partial: true },
  { metadata: { rolepatch_mode: 'test_mode' } },
])('leaves an inconsistent refund open %#', async (extra) => {
  vi.stubEnv('DODO_PAYMENTS_ENVIRONMENT', 'live_mode');
  await deliver('payment.succeeded', { metadata: {} });
  expect((await deliver('refund.succeeded', extra)).status).toBeGreaterThanOrEqual(400);
  expect(pending()).toHaveLength(1);
  expect(balance()).toBe(17);
});

it('keeps the review when notification fails and closes once on concurrent full refunds', async () => {
  vi.stubEnv('DODO_PAYMENTS_ENVIRONMENT', 'live_mode');
  alert.mockRejectedValueOnce(new Error('unreachable'));
  expect((await deliver('payment.succeeded', { metadata: {} })).status).toBe(422);
  expect(pending()).toHaveLength(1);
  const replies = await Promise.all([deliver('refund.succeeded'), deliver('refund.succeeded')]);
  expect(replies.map((r) => r.status)).toEqual([200, 200]);
  expect(pending()).toEqual([]);
  expect(balance()).toBe(17);
  expect(alert).toHaveBeenCalledOnce();
});

it('does not alert or close a hold as uncredited after a real grant', async () => {
  vi.stubEnv('DODO_PAYMENTS_ENVIRONMENT', 'live_mode');
  expect(
    (await deliver('payment.succeeded', { metadata: marked, checkout_session_id: 'session-1' }))
      .status
  ).toBe(200);
  expect((await deliver('refund.succeeded')).status).toBe(200);
  expect(alert).not.toHaveBeenCalled();
  expect(balance()).toBe(17);
});

it('requires reconciliation when a payment ID crosses live sessions', async () => {
  vi.stubEnv('DODO_PAYMENTS_ENVIRONMENT', 'live_mode');
  sql.exec(
    "INSERT INTO live_checkout_sessions(session_id,user_id,product_id) VALUES ('session-2','buyer','starter-test')"
  );
  const first = { metadata: marked, checkout_session_id: 'session-1' };
  const second = { metadata: marked, checkout_session_id: 'session-2' };
  expect((await deliver('payment.succeeded', first)).status).toBe(200);
  for (let attempt = 0; attempt < 2; attempt++) {
    const conflict = await deliver('payment.succeeded', second);
    expect(conflict.status).toBe(422);
    expect(await conflict.text()).toContain('reconciliation');
  }
  expect(alert).not.toHaveBeenCalled();
  expect(sql.prepare('SELECT * FROM pack_reviews').all()).toEqual([]);
  expect(sql.prepare('SELECT * FROM live_checkout_claims').all()).toEqual([
    { session_id: 'session-1', payment_id: 'payment-1' },
  ]);
  expect((await deliver('payment.succeeded', first)).status).toBe(200);
  expect(balance()).toBe(27);
  expect((await deliver('payment.succeeded', { ...second, payment_id: 'payment-2' })).status).toBe(
    200
  );
  expect(balance()).toBe(37);
});

it('does not associate a previously recorded payment with an unused live checkout', async () => {
  vi.stubEnv('DODO_PAYMENTS_ENVIRONMENT', 'live_mode');
  sql.exec(`
    INSERT INTO payments (id,user_id,product_id,amount_cents,tokens_granted,status)
    VALUES ('payment-1','buyer','starter-test',500,10,'completed')
  `);
  const order = { metadata: marked, checkout_session_id: 'session-1' };
  const conflict = await deliver('payment.succeeded', order);
  expect(conflict.status).toBe(422);
  expect(await conflict.text()).toContain('reconciliation');
  expect(balance()).toBe(17);
  expect(sql.prepare('SELECT * FROM pack_reviews').all()).toEqual([]);
  expect(sql.prepare('SELECT * FROM live_checkout_claims').all()).toEqual([]);
  expect(alert).not.toHaveBeenCalled();
});

it('never flags a recorded payment as uncredited when the session is absent or unknown', async () => {
  vi.stubEnv('DODO_PAYMENTS_ENVIRONMENT', 'live_mode');
  sql.exec(
    "INSERT INTO payments (id,user_id,product_id,amount_cents,tokens_granted,status) VALUES ('payment-1','buyer','starter-test',500,10,'completed')"
  );
  expect((await deliver('payment.succeeded', { metadata: {} })).status).toBe(200);
  expect(
    (await deliver('payment.succeeded', { metadata: marked, checkout_session_id: 'unknown' }))
      .status
  ).toBe(422);
  expect(alert).not.toHaveBeenCalled();
  expect(sql.prepare('SELECT * FROM pack_reviews').all()).toEqual([]);
});

it('retries failed alerts once across concurrent redelivery and stops after success', async () => {
  vi.stubEnv('DODO_PAYMENTS_ENVIRONMENT', 'live_mode');
  alert.mockResolvedValueOnce(false);
  const retry = () => deliver('payment.succeeded', { metadata: {} });
  await retry();
  await Promise.all([retry(), retry()]);
  await retry();
  expect(alert).toHaveBeenCalledTimes(2);
  expect(pending()).toHaveLength(1);
});

it('holds a payment for a known session when a product mapping changes', async () => {
  vi.stubEnv('DODO_PAYMENTS_ENVIRONMENT', 'live_mode');
  vi.stubEnv('DODO_PRODUCT_STARTER', 'replacement');
  const order = { metadata: marked, checkout_session_id: 'session-1' };
  expect((await deliver('payment.succeeded', order)).status).toBe(422);
  expect(pending()).toEqual([{ payment_id: 'payment-1' }]);
  expect(balance()).toBe(17);
});

it('recovers an interrupted alert only after its delivery lease expires', async () => {
  vi.stubEnv('DODO_PAYMENTS_ENVIRONMENT', 'live_mode');
  sql.exec(
    "INSERT INTO pack_reviews(payment_id,alert_retry_at) VALUES ('payment-1',unixepoch()+30)"
  );
  await deliver('payment.succeeded', { metadata: {} });
  expect(alert).not.toHaveBeenCalled();
  sql.exec('UPDATE pack_reviews SET alert_retry_at=unixepoch()-1');
  await deliver('payment.succeeded', { metadata: {} });
  expect(alert).toHaveBeenCalledOnce();
  expect(pending()).toHaveLength(1);
});

it('acknowledges a settled payment only on its original session after a mapping change', async () => {
  vi.stubEnv('DODO_PAYMENTS_ENVIRONMENT', 'live_mode');
  const order = { metadata: marked, checkout_session_id: 'session-1' };
  expect((await deliver('payment.succeeded', order)).status).toBe(200);
  vi.stubEnv('DODO_PRODUCT_STARTER', 'replacement');
  expect((await deliver('payment.succeeded', order)).status).toBe(200);
  sql.exec(
    "INSERT INTO live_checkout_sessions VALUES('session-2','buyer','starter-test',unixepoch())"
  );
  expect(
    (await deliver('payment.succeeded', { ...order, checkout_session_id: 'session-2' })).status
  ).toBe(422);
  expect(balance()).toBe(27);
  expect(alert).not.toHaveBeenCalled();
  expect(pending()).toEqual([]);
});
