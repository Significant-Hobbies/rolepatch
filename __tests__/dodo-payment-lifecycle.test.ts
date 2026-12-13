// @vitest-environment node
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { Webhook } from 'standardwebhooks';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import { POST } from '@/app/api/webhook/dodo-payments/route';
import { db } from '@/lib/db';

const { DatabaseSync } = createRequire(import.meta.url)('node:sqlite');
const signingKey = Buffer.from('local-dodo-test-fixture').toString('base64');
let sql: InstanceType<typeof DatabaseSync>;
const headers = vi.hoisted(() => vi.fn());

vi.mock('next/headers', () => ({ headers }));
vi.mock('@/lib/db', () => ({ db: { execute: vi.fn(), batch: vi.fn() } }));

beforeEach(() => {
  vi.stubEnv('DODO_PAYMENTS_WEBHOOK_KEY', signingKey);
  vi.stubEnv('DODO_PRODUCT_STARTER', 'starter-test');
  sql = new DatabaseSync(':memory:');
  sql.exec(readFileSync('migrations/0001_initial_schema.sql', 'utf8'));
  sql.exec("INSERT INTO users (id, email) VALUES ('buyer', 'buyer@example.com')");
  sql.exec("INSERT INTO token_balances (user_id, balance) VALUES ('buyer', 17)");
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
    data: {
      payment_id: 'payment-1',
      metadata: { user_id: 'buyer' },
      product_cart: [{ product_id: 'starter-test', quantity: 1 }],
      total_amount: 500,
      currency: 'USD',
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
