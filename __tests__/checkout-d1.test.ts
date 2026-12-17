// @vitest-environment node
import { readdirSync, readFileSync } from 'node:fs';
import { betterAuth } from 'better-auth';
import { testUtils } from 'better-auth/plugins';
import { NextRequest } from 'next/server';
import { Webhook } from 'standardwebhooks';
import { afterAll, beforeAll, beforeEach, expect, it, vi } from 'vitest';
import { getPlatformProxy, unstable_splitSqlQuery } from 'wrangler';
import { POST as checkout } from '@/app/api/checkout/route';
import { POST as receive } from '@/app/api/webhook/dodo-payments/route';
import { buildAuthOptions } from '@/lib/auth';
import { db } from '@/lib/db';

let platform: Awaited<ReturnType<typeof getPlatformProxy>>;
let requestHeaders = new Headers();
const create = vi.hoisted(() => vi.fn());
vi.mock('@opennextjs/cloudflare', () => ({ getCloudflareContext: () => ({ env: platform.env }) }));
vi.mock('@/lib/ping', () => ({ ping: vi.fn().mockResolvedValue(true) }));
vi.mock('next/headers', () => ({ headers: async () => requestHeaders }));
vi.mock('dodopayments', () => ({
  default: class {
    checkoutSessions = { create };
  },
}));

const fixture = Buffer.from('offline-checkout-test').toString('base64');
beforeAll(async () => {
  platform = await getPlatformProxy({
    configPath: '__tests__/fixtures/legacy-tracker/wrangler.json',
    persist: false,
  });
  for (const file of readdirSync('migrations')
    .filter((f) => f.endsWith('.sql'))
    .sort()) {
    await db.batch(unstable_splitSqlQuery(readFileSync(`migrations/${file}`, 'utf8')));
  }
  vi.stubEnv('DODO_PAYMENTS_API_KEY', 'offline-fixture');
  vi.stubEnv('DODO_PAYMENTS_WEBHOOK_KEY', fixture);
  vi.stubEnv('DODO_PAYMENTS_ENVIRONMENT', 'test_mode');
  vi.stubEnv('DODO_PAYMENTS_RETURN_URL', 'https://example.com/pricing');
  vi.stubEnv('DODO_PRODUCT_STARTER', 'starter-test');
}, 30000);

beforeEach(() => {
  requestHeaders = new Headers();
  create.mockReset().mockResolvedValue({ checkout_url: 'https://checkout.example/session' });
});

afterAll(async () => {
  vi.unstubAllEnvs();
  await platform?.dispose();
});

async function login(label: string) {
  const auth = betterAuth({
    ...buildAuthOptions({}),
    telemetry: { enabled: false },
    plugins: [testUtils()],
  });
  const { test } = await auth.$context;
  const user = await test.saveUser(test.createUser({ email: `${label}@example.com`, name: label }));
  requestHeaders = (await test.login({ userId: user.id })).headers;
  return user;
}

function buy() {
  return checkout(
    new NextRequest('https://example.com/api/checkout', {
      method: 'POST',
      body: JSON.stringify({ packId: 'starter', userId: 'other' }),
    })
  );
}

async function balance(id: string) {
  const result = await db.execute({
    sql: 'SELECT balance FROM token_balances WHERE user_id=?',
    args: [id],
  });
  return result.rows[0]?.balance;
}

function deliver(
  type: 'payment.succeeded' | 'refund.succeeded',
  metadata: unknown,
  partial = false,
  sessionId?: string,
  paymentId = 'pay_test'
) {
  const data =
    type === 'payment.succeeded'
      ? {
          payload_type: 'Payment',
          metadata,
          product_cart: [{ product_id: 'starter-test', quantity: 1 }],
          total_amount: 500,
        }
      : {
          payload_type: 'Refund',
          refund_id: 'ref_test',
          is_partial: partial,
          amount: partial ? 100 : 500,
        };
  const body = JSON.stringify({
    type,
    data: {
      payment_id: paymentId,
      checkout_session_id: sessionId,
      status: 'succeeded',
      currency: 'USD',
      ...data,
    },
  });
  const time = new Date();
  requestHeaders = new Headers({
    'webhook-id': 'msg_test',
    'webhook-timestamp': String(Math.floor(time.getTime() / 1000)),
    'webhook-signature': new Webhook(fixture).sign('msg_test', time, body),
  });
  return receive(
    new Request('https://example.com/api/webhook/dodo-payments', { method: 'POST', body })
  );
}

it('prepares a fresh signed-in buyer before checkout, then settles and reverses once', async () => {
  const user = await login('buyer');
  expect(await balance(user.id)).toBeUndefined();
  expect((await buy()).status).toBe(200);
  expect(create).toHaveBeenCalledOnce();
  const { metadata } = create.mock.calls[0][0];
  expect(metadata.user_id).toBe(user.id);
  expect(await balance(user.id)).toBe(3);
  expect((await deliver('payment.succeeded', metadata)).status).toBe(200);
  expect((await deliver('payment.succeeded', metadata)).status).toBe(200);
  expect(await balance(user.id)).toBe(13);
  expect((await deliver('refund.succeeded', metadata, true)).status).toBe(422);
  expect(await balance(user.id)).toBe(13);
  await db.execute(
    "CREATE TRIGGER reject_refund BEFORE UPDATE ON payments BEGIN SELECT RAISE(ABORT, 'refund rollback'); END"
  );
  try {
    await expect(deliver('refund.succeeded', metadata)).rejects.toThrow('refund rollback');
    expect(await balance(user.id)).toBe(13);
  } finally {
    await db.execute('DROP TRIGGER reject_refund');
  }
  expect((await deliver('refund.succeeded', metadata)).status).toBe(200);
  expect((await deliver('refund.succeeded', metadata)).status).toBe(200);
  expect(await balance(user.id)).toBe(3);
  const ledger = await db.execute({
    sql: 'SELECT amount FROM token_transactions WHERE user_id=? ORDER BY rowid',
    args: [user.id],
  });
  expect(ledger.rows.map((row) => row.amount)).toEqual([10, -10]);
});

it('cannot open checkout when the same email belongs to a different app ID', async () => {
  const user = await login('conflict');
  await db.execute({ sql: "INSERT INTO users(id,email) VALUES('prior',?)", args: [user.email] });
  await db.execute("INSERT INTO token_balances(user_id,balance) VALUES('prior',19)");
  const response = await buy();
  expect(response.status).toBe(409);
  expect((await response.json()).detail).toEqual({ reason: 'account_mismatch', retryable: false });
  expect(create).not.toHaveBeenCalled();
  expect(await balance(user.id)).toBeUndefined();
  expect(await balance('prior')).toBe(19);
});

it('keeps the signup balance when only the app user was previously synchronized', async () => {
  const user = await login('partial');
  await db.execute({ sql: 'INSERT INTO users(id,email) VALUES(?,?)', args: [user.id, user.email] });
  expect((await buy()).status).toBe(200);
  expect(await balance(user.id)).toBe(3);
  await db.execute({ sql: 'UPDATE token_balances SET balance=0 WHERE user_id=?', args: [user.id] });
  expect((await buy()).status).toBe(200);
  expect(await balance(user.id)).toBe(0);
});

it('rejects a stale app email for the same authenticated ID', async () => {
  const user = await login('changed');
  await db.execute({
    sql: "INSERT INTO users(id,email) VALUES(?,'old@example.com')",
    args: [user.id],
  });
  const response = await buy();
  expect(response.status).toBe(409);
  expect((await response.json()).detail).toEqual({ reason: 'account_mismatch', retryable: false });
  expect(create).not.toHaveBeenCalled();
  expect(await balance(user.id)).toBeUndefined();
});

it('rolls back a failed balance write before contacting the provider and allows a retry', async () => {
  const user = await login('retry');
  await db.execute(
    "CREATE TRIGGER reject_checkout BEFORE INSERT ON token_balances BEGIN SELECT RAISE(ABORT, 'fixture failure'); END"
  );
  try {
    const response = await buy();
    expect(response.status).toBe(503);
    expect((await response.json()).detail.retryable).toBe(true);
    expect(create).not.toHaveBeenCalled();
    expect(
      (await db.execute({ sql: 'SELECT id FROM users WHERE id=?', args: [user.id] })).rows
    ).toHaveLength(0);
  } finally {
    await db.execute('DROP TRIGGER reject_checkout');
  }
  expect((await buy()).status).toBe(200);
  expect(create).toHaveBeenCalledOnce();
  expect(await balance(user.id)).toBe(3);
});

it('rejects checkout without a session before app database writes', async () => {
  const batch = vi.spyOn(db, 'batch');
  try {
    expect((await buy()).status).toBe(401);
    expect(create).not.toHaveBeenCalled();
    expect(batch).not.toHaveBeenCalled();
  } finally {
    batch.mockRestore();
  }
});

it('rejects a revoked session without creating an app ledger', async () => {
  const user = await login('revoked');
  await db.execute({ sql: 'DELETE FROM "session" WHERE userId=?', args: [user.id] });
  expect((await buy()).status).toBe(401);
  expect(create).not.toHaveBeenCalled();
  expect(await balance(user.id)).toBeUndefined();
});

it('prepares a single signup balance across two simultaneous checkouts', async () => {
  const user = await login('parallel');
  const responses = await Promise.all([buy(), buy()]);
  expect(responses.map((response) => response.status)).toEqual([200, 200]);
  expect(await balance(user.id)).toBe(3);
  expect(create).toHaveBeenCalledTimes(2);
});

it('binds an authenticated live checkout before handing off and reconciles unmatched payments', async () => {
  const buyer = await login('session-owner');
  vi.stubEnv('DODO_PAYMENTS_ENVIRONMENT', 'live_mode');
  vi.stubEnv('DODO_LIVE_CHECKOUT_ENABLED', 'true');
  try {
    create.mockResolvedValue({
      session_id: 'cks_owned',
      checkout_url: 'https://checkout.example/live',
    });
    expect((await buy()).status).toBe(200);
    const { metadata } = create.mock.calls[0][0];
    const send = (session: string, payment: string) =>
      deliver('payment.succeeded', metadata, false, session, payment);
    vi.stubEnv('DODO_LIVE_CHECKOUT_ENABLED', 'false');
    expect((await send('cks_direct', 'pay_direct')).status).toBe(422);
    const pending = async () =>
      (
        await db.execute(
          "SELECT payment_id FROM pending_pack_reviews WHERE payment_id='pay_direct'"
        )
      ).rows.length;
    expect(await pending()).toBe(1);
    const refund = () => deliver('refund.succeeded', {}, false, 'cks_direct', 'pay_direct');
    expect((await refund()).status).toBe(200);
    expect((await refund()).status).toBe(200);
    expect(await pending()).toBe(0);
    expect((await send('cks_direct', 'pay_direct')).status).toBe(200);
    // A delayed session match must not credit an already refunded payment.
    expect((await send('cks_owned', 'pay_direct')).status).toBe(200);
    expect(await balance(buyer.id)).toBe(3);
    expect((await send('cks_owned', 'pay_owned')).status).toBe(200);
    expect((await send('cks_owned', 'pay_owned')).status).toBe(200);
    expect(await balance(buyer.id)).toBe(13);
    expect((await deliver('refund.succeeded', {}, false, 'cks_owned', 'pay_owned')).status).toBe(
      200
    );
    expect(await balance(buyer.id)).toBe(3);
    expect((await send('cks_owned', 'pay_again')).status).toBe(422);
    expect(await balance(buyer.id)).toBe(3);
  } finally {
    vi.stubEnv('DODO_PAYMENTS_ENVIRONMENT', 'test_mode');
    vi.stubEnv('DODO_LIVE_CHECKOUT_ENABLED', undefined);
  }
});
