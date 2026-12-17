import { beforeEach, describe, expect, it, vi } from 'vitest';

import type * as CheckoutRoute from '@/app/api/checkout/route';

const mocks = vi.hoisted(() => ({
  getSession: vi.fn(),
  batch: vi.fn(),
  save: vi.fn(),
  checkoutCreate: vi.fn(),
  dodoConstructor: vi.fn(),
}));

vi.mock('next/headers', () => ({
  headers: async () => ({ get: () => null }),
}));

vi.mock('@/lib/auth', () => ({
  getAuth: () => ({
    api: {
      getSession: (...args: unknown[]) => mocks.getSession(...args),
    },
  }),
}));

vi.mock('@/lib/db', () => ({ db: { batch: mocks.batch, execute: mocks.save } }));

vi.mock('dodopayments', () => ({
  default: vi.fn(function DodoPayments(options: unknown) {
    mocks.dodoConstructor(options);
    return {
      checkoutSessions: {
        create: (...args: unknown[]) => mocks.checkoutCreate(...args),
      },
    };
  }),
}));

function makeReq(body: unknown) {
  return new Request('https://rolepatch.com/api/checkout', {
    method: 'POST',
    body: JSON.stringify(body),
    headers: { 'content-type': 'application/json' },
  }) as Parameters<(typeof CheckoutRoute)['POST']>[0];
}

function makeRawReq(body: string) {
  return new Request('https://rolepatch.com/api/checkout', {
    method: 'POST',
    body,
    headers: { 'content-type': 'application/json' },
  }) as Parameters<(typeof CheckoutRoute)['POST']>[0];
}

beforeEach(() => {
  vi.resetModules();
  vi.unstubAllEnvs();
  vi.stubEnv('DODO_PAYMENTS_API_KEY', 'dodo_test_key');
  vi.stubEnv('DODO_PAYMENTS_WEBHOOK_KEY', 'test_fixture');
  vi.stubEnv('DODO_PAYMENTS_ENVIRONMENT', 'test_mode');
  vi.stubEnv('DODO_PAYMENTS_RETURN_URL', 'https://rolepatch.com/pricing');
  vi.stubEnv('DODO_PRODUCT_STARTER', 'prod_starter');
  vi.stubEnv('DODO_PRODUCT_PRO', 'prod_pro');
  vi.stubEnv('DODO_PRODUCT_BULK', 'prod_bulk');
  mocks.getSession.mockReset();
  mocks.batch.mockReset().mockResolvedValue([{}, {}, { rows: [{ ready: 1 }] }]);
  mocks.save.mockReset().mockResolvedValue({ rowsAffected: 1 });
  mocks.checkoutCreate.mockReset();
  mocks.checkoutCreate.mockResolvedValue({
    session_id: 'session_1',
    checkout_url: 'https://checkout.example/session_1',
  });
  mocks.dodoConstructor.mockReset();
});

describe('POST /api/checkout', () => {
  it('rejects signed-out checkout attempts', async () => {
    mocks.getSession.mockResolvedValue(null);

    const { POST } = await import('@/app/api/checkout/route');
    const res = await POST(makeReq({ packId: 'starter' }));

    expect(res.status).toBe(401);
    expect(await res.json()).toEqual({ error: 'Not authenticated' });
    expect(mocks.dodoConstructor).not.toHaveBeenCalled();
    expect(mocks.checkoutCreate).not.toHaveBeenCalled();
  });

  it.each(['enterprise', 'constructor', '__proto__'])(
    'rejects unknown pack %s before checkout',
    async (packId) => {
      mocks.getSession.mockResolvedValue({
        user: { id: 'user_1', email: 'user@example.com', name: 'User One' },
      });

      const { POST } = await import('@/app/api/checkout/route');
      const res = await POST(makeReq({ packId }));

      expect(res.status).toBe(400);
      expect(await res.json()).toEqual({ error: 'Invalid pack' });
      expect(mocks.dodoConstructor).not.toHaveBeenCalled();
      expect(mocks.checkoutCreate).not.toHaveBeenCalled();
    }
  );

  it('rejects malformed JSON before creating a checkout session', async () => {
    mocks.getSession.mockResolvedValue({
      user: { id: 'user_1', email: 'user@example.com', name: 'User One' },
    });

    const { POST } = await import('@/app/api/checkout/route');
    const res = await POST(makeRawReq('{not-json'));

    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({ error: 'Invalid JSON' });
    expect(mocks.dodoConstructor).not.toHaveBeenCalled();
    expect(mocks.checkoutCreate).not.toHaveBeenCalled();
  });

  it('rejects non-string token packs before creating a checkout session', async () => {
    mocks.getSession.mockResolvedValue({
      user: { id: 'user_1', email: 'user@example.com', name: 'User One' },
    });

    const { POST } = await import('@/app/api/checkout/route');
    const res = await POST(makeReq({ packId: 123 }));

    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({ error: 'Invalid pack' });
    expect(mocks.dodoConstructor).not.toHaveBeenCalled();
    expect(mocks.checkoutCreate).not.toHaveBeenCalled();
  });

  it('creates a Dodo checkout session for the selected pack and authenticated user', async () => {
    vi.stubEnv('DODO_PAYMENTS_API_KEY', ' dodo_test_key ');
    vi.stubEnv('DODO_PAYMENTS_RETURN_URL', ' https://rolepatch.com/pricing ');
    mocks.getSession.mockResolvedValue({
      user: { id: 'user_1', email: 'user@example.com', name: 'User One' },
    });

    const { POST } = await import('@/app/api/checkout/route');
    const res = await POST(makeReq({ packId: 'pro' }));

    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ checkout_url: 'https://checkout.example/session_1' });
    expect(mocks.batch).toHaveBeenCalledOnce();
    expect(mocks.batch.mock.calls[0][0]).toHaveLength(3);
    expect(mocks.batch).toHaveBeenCalledBefore(mocks.checkoutCreate);
    expect(mocks.dodoConstructor).toHaveBeenCalledWith({
      bearerToken: 'dodo_test_key',
      environment: 'test_mode',
    });
    expect(mocks.checkoutCreate).toHaveBeenCalledWith({
      product_cart: [{ product_id: 'prod_pro', quantity: 1 }],
      customer: { email: 'user@example.com', name: 'User One' },
      return_url: 'https://rolepatch.com/pricing',
      metadata: { user_id: 'user_1', rolepatch_mode: 'test_mode' },
    });
  });

  it.each(['DODO_PAYMENTS_API_KEY', 'DODO_PAYMENTS_WEBHOOK_KEY', 'DODO_PAYMENTS_ENVIRONMENT'])(
    'blocks checkout when %s is missing',
    async (key) => {
      vi.stubEnv(key, '');
      mocks.getSession.mockResolvedValue({
        user: { id: 'user_1', email: 'user@example.com', name: 'User One' },
      });

      const { POST } = await import('@/app/api/checkout/route');
      const res = await POST(makeReq({ packId: 'starter' }));

      expect(res.status).toBe(503);
      expect(mocks.batch).not.toHaveBeenCalled();
      expect(await res.json()).toEqual({
        error: 'Checkout is not configured yet. Please try again later.',
        detail: { reason: 'not_configured', retryable: false },
      });
      expect(mocks.checkoutCreate).not.toHaveBeenCalled();
    }
  );

  it('fails closed when balance preparation fails and keeps database details private', async () => {
    mocks.getSession.mockResolvedValue({ user: { id: 'buyer', email: 'buyer@example.com' } });
    mocks.batch.mockRejectedValue(new Error('private account information'));
    const log = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    try {
      const { POST } = await import('@/app/api/checkout/route');
      const response = await POST(makeReq({ packId: 'starter' }));
      expect(response.status).toBe(503);
      const body = await response.json();
      expect(body.detail).toEqual({ reason: 'account_unavailable', retryable: true });
      expect(JSON.stringify(body)).not.toContain('private account information');
      expect(log.mock.calls).toEqual([['[checkout] token balance preparation failed']]);
      expect(mocks.checkoutCreate).not.toHaveBeenCalled();
    } finally {
      log.mockRestore();
    }
  });

  it('rejects a missing exact ledger match without advising a retry', async () => {
    mocks.getSession.mockResolvedValue({ user: { id: 'buyer', email: 'buyer@example.com' } });
    mocks.batch.mockResolvedValue([{}, {}, { rows: [] }]);
    const { POST } = await import('@/app/api/checkout/route');
    const response = await POST(makeReq({ packId: 'starter' }));
    expect(response.status).toBe(409);
    expect((await response.json()).detail).toEqual({
      reason: 'account_mismatch',
      retryable: false,
    });
    expect(mocks.checkoutCreate).not.toHaveBeenCalled();
  });

  it.each([
    ['DODO_PRODUCT_PRO', 'prod_starter'],
    ['DODO_PRODUCT_STARTER', ''],
  ])('reports unavailable checkout for invalid %s setup', async (key, value) => {
    vi.stubEnv(key, value);
    mocks.getSession.mockResolvedValue({ user: { id: 'buyer', email: 'buyer@example.com' } });
    const { POST } = await import('@/app/api/checkout/route');
    const response = await POST(makeReq({ packId: 'starter' }));
    expect(response.status).toBe(503);
    expect((await response.json()).detail.reason).toBe('not_configured');
    expect(mocks.batch).not.toHaveBeenCalled();
    expect(mocks.checkoutCreate).not.toHaveBeenCalled();
  });

  it.each([null, '/pay', 'invalid', 'http://checkout.example.org'])(
    'reports a provider error for an unusable checkout URL %s',
    async (checkout_url) => {
      mocks.getSession.mockResolvedValue({ user: { id: 'buyer', email: 'buyer@example.com' } });
      mocks.checkoutCreate.mockResolvedValue({ checkout_url });
      const { POST } = await import('@/app/api/checkout/route');
      const response = await POST(makeReq({ packId: 'starter' }));
      expect(response.status).toBe(502);
      expect((await response.json()).detail.retryable).toBe(true);
    }
  );

  it('maps Dodo provider failures to retryable checkout copy', async () => {
    mocks.getSession.mockResolvedValue({
      user: { id: 'user_1', email: 'user@example.com', name: 'User One' },
    });
    mocks.checkoutCreate.mockRejectedValue(new Error('Dodo HTTP 503 raw provider details'));

    const { POST } = await import('@/app/api/checkout/route');
    const res = await POST(makeReq({ packId: 'starter' }));

    expect(res.status).toBe(502);
    const json = await res.json();
    expect(json).toEqual({
      error: 'Checkout is temporarily unavailable. Try again in a few minutes.',
      detail: { reason: 'provider_unavailable', retryable: true },
    });
    expect(json.error).not.toContain('Dodo');
    expect(json.error).not.toContain('503');
  });
});

describe('live checkout hold', () => {
  it.each(['starter', 'pro', 'bulk'])('requires exact server approval for %s', async (packId) => {
    vi.stubEnv('DODO_PAYMENTS_ENVIRONMENT', 'live_mode');
    mocks.getSession.mockResolvedValue({ user: { id: 'buyer', email: 'buyer@example.com' } });
    const { POST } = await import('@/app/api/checkout/route');
    for (const value of [undefined, '', 'false', '1', 'TRUE', ' true ']) {
      vi.stubEnv('DODO_LIVE_CHECKOUT_ENABLED', value);
      const res = await POST(makeReq({ packId, DODO_LIVE_CHECKOUT_ENABLED: 'true' }));
      expect(res.status).toBe(503);
      expect((await res.json()).detail).toEqual({ reason: 'not_configured', retryable: false });
    }
    expect(mocks.batch).not.toHaveBeenCalled();
    expect(mocks.dodoConstructor).not.toHaveBeenCalled();
    expect(mocks.checkoutCreate).not.toHaveBeenCalled();

    expect(mocks.save).not.toHaveBeenCalled();
    vi.stubEnv('DODO_LIVE_CHECKOUT_ENABLED', 'true');
    expect((await POST(makeReq({ packId }))).status).toBe(200);
    expect(mocks.checkoutCreate).toHaveBeenCalledWith(
      expect.objectContaining({
        metadata: { user_id: 'buyer', rolepatch_mode: 'live_mode' },
      })
    );
    expect(mocks.save).toHaveBeenCalledWith(
      expect.objectContaining({ args: ['session_1', 'buyer', `prod_${packId}`] })
    );
    expect(mocks.save).toHaveBeenCalledOnce();
    vi.stubEnv('DODO_LIVE_CHECKOUT_ENABLED', 'false');
    expect((await POST(makeReq({ packId }))).status).toBe(503);
    expect(mocks.batch).toHaveBeenCalledOnce();
    expect(mocks.checkoutCreate).toHaveBeenCalledOnce();
  });
});

it('withholds a live checkout URL when session identity cannot be saved', async () => {
  vi.stubEnv('DODO_PAYMENTS_ENVIRONMENT', 'live_mode');
  vi.stubEnv('DODO_LIVE_CHECKOUT_ENABLED', 'true');
  mocks.getSession.mockResolvedValue({ user: { id: 'buyer', email: 'buyer@example.com' } });
  const { POST } = await import('@/app/api/checkout/route');
  mocks.checkoutCreate.mockResolvedValueOnce({ checkout_url: 'https://checkout.example/unbound' });
  const missing = await POST(makeReq({ packId: 'starter' }));
  expect(missing.status).toBe(502);
  expect(mocks.save).not.toHaveBeenCalled();
  mocks.save.mockRejectedValueOnce(new Error('db unavailable'));
  const failed = await POST(makeReq({ packId: 'starter' }));
  expect(failed.status).toBeGreaterThanOrEqual(500);
  expect(await failed.text()).not.toContain('checkout.example');
});
