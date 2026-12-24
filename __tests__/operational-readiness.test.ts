import { describe, expect, it } from 'vitest';

import { getOperationalReadiness } from '@/lib/operational-readiness';

describe('operational readiness', () => {
  it('marks Cloudflare browser and email dependencies ready when configured', async () => {
    const readiness = await getOperationalReadiness({
      browserBindingDetected: true,
      knowledgebaseBindingDetected: true,
      now: 123,
      env: {
        RESEND_API_KEY: 'resend-secret',
        EMAIL_FROM: 'RolePatch <alerts@example.com>',
        RAG_SERVICE_KEY: 'rag-secret',
        ROLEPATCH_RAG_INDEX_ID: 'rolepatch-index',
        BETTER_AUTH_SECRET: 'auth-secret',
        BETTER_AUTH_URL: 'https://rolepatch.com',
        GOOGLE_CLIENT_ID: 'google-client',
        GOOGLE_CLIENT_SECRET: 'google-secret',
        DODO_PAYMENTS_API_KEY: 'dodo-api-secret',
        DODO_PAYMENTS_ENVIRONMENT: 'test_mode',
        DODO_PAYMENTS_WEBHOOK_KEY: 'dodo-webhook-secret',
        DODO_PAYMENTS_RETURN_URL: 'https://rolepatch.com/pricing',
        DODO_PRODUCT_STARTER: 'prod-starter',
        DODO_PRODUCT_PRO: 'prod-pro',
        DODO_PRODUCT_BULK: 'prod-bulk',
      },
      freeAiBindingDetected: true,
    });

    expect(readiness.generatedAt).toBe(123);
    expect(readiness.items.find((item) => item.id === 'browser-rendering')?.status).toBe('ready');
    expect(readiness.items.find((item) => item.id === 'outbound-email')?.status).toBe('ready');
    expect(readiness.items.find((item) => item.id === 'ai-runtime')?.status).toBe('ready');
    expect(readiness.items.find((item) => item.id === 'knowledgebase-similarity')?.status).toBe(
      'ready'
    );
    expect(readiness.items.find((item) => item.id === 'knowledgebase-similarity')?.detail).toMatch(
      /service binding is configured/i
    );
    expect(readiness.items.find((item) => item.id === 'auth-oauth')?.status).toBe('ready');
    expect(readiness.items.find((item) => item.id === 'payment-checkout')?.status).toBe('ready');
    expect(readiness.items.find((item) => item.id === 'payment-webhook')?.status).toBe('ready');
  });

  it('reports safe setup gaps without leaking configured secret values', async () => {
    const readiness = await getOperationalReadiness({
      browserBindingDetected: false,
      workersAiBindingDetected: true,
      env: {
        NODE_ENV: 'production',
        RESEND_API_KEY: 'resend-secret',
        AI_BASE_URL: 'https://direct.example.com/v1',
        AI_API_KEY: 'direct-secret',
        AI_MODEL: 'free-model',
        BETTER_AUTH_SECRET: 'auth-secret',
        DODO_PAYMENTS_API_KEY: 'dodo-api-secret',
        DODO_PAYMENTS_ENVIRONMENT: 'test_mode',
        DODO_PAYMENTS_WEBHOOK_KEY: 'dodo-webhook-secret',
        DODO_PRODUCT_STARTER: 'prod-starter',
      },
    });

    expect(readiness.items.find((item) => item.id === 'browser-rendering')?.status).toBe(
      'needs_setup'
    );
    expect(readiness.items.find((item) => item.id === 'email-from')?.status).toBe('code_ready');
    expect(readiness.items.find((item) => item.id === 'auth-oauth')?.status).toBe('needs_setup');
    expect(readiness.items.find((item) => item.id === 'ai-runtime')?.status).toBe('needs_setup');
    expect(readiness.items.find((item) => item.id === 'ai-runtime')?.detail).toMatch(
      /gateway service binding/i
    );
    expect(readiness.items.find((item) => item.id === 'knowledgebase-similarity')?.status).toBe(
      'needs_setup'
    );
    expect(readiness.items.find((item) => item.id === 'payment-checkout')?.status).toBe(
      'needs_setup'
    );
    expect(readiness.items.find((item) => item.id === 'payment-webhook')?.status).toBe(
      'needs_setup'
    );

    const serialized = JSON.stringify(readiness);
    expect(serialized).not.toContain('resend-secret');
    expect(serialized).not.toContain('direct-secret');
    expect(serialized).not.toContain('rag-secret');
    expect(serialized).not.toContain('auth-secret');
    expect(serialized).not.toContain('dodo-api-secret');
    expect(serialized).not.toContain('dodo-webhook-secret');
    expect(serialized).not.toContain('prod-starter');
  });

  it('marks Knowledgebase ready with HTTPS fallback when only key and index are configured', async () => {
    const readiness = await getOperationalReadiness({
      browserBindingDetected: true,
      knowledgebaseBindingDetected: false,
      env: {
        RAG_SERVICE_KEY: 'rag-secret',
        ROLEPATCH_RAG_INDEX_ID: 'rolepatch-index',
      },
    });

    const item = readiness.items.find((entry) => entry.id === 'knowledgebase-similarity');
    expect(item?.status).toBe('ready');
    expect(item?.detail).toMatch(/HTTPS service fallback/i);
  });

  it('marks the managed AI runtime ready when the Free AI gateway binding is present', async () => {
    const readiness = await getOperationalReadiness({
      freeAiBindingDetected: true,
      env: { NODE_ENV: 'production' },
    });

    const item = readiness.items.find((entry) => entry.id === 'ai-runtime');
    expect(item?.status).toBe('ready');
    expect(item?.detail).toMatch(/Free AI gateway service binding/i);
  });

  it('reports development Workers AI as code ready, not production managed readiness', async () => {
    const readiness = await getOperationalReadiness({
      workersAiBindingDetected: true,
      env: {},
    });

    const item = readiness.items.find((entry) => entry.id === 'ai-runtime');
    expect(item?.status).toBe('code_ready');
    expect(item?.detail).toMatch(/development AI fallback/i);
  });
});

it.each([
  { mode: 'live_mode', enabled: undefined, paused: true, valid: true },
  { mode: 'live_mode', enabled: 'false', paused: true, valid: true },
  { mode: 'live_mode', enabled: 'true', paused: false, valid: true },
  { mode: 'test_mode', enabled: 'false', paused: false, valid: true },
  { mode: undefined, enabled: 'true', paused: false, valid: false },
  { mode: 'invalid', enabled: 'true', paused: false, valid: false },
])(
  'keeps webhook readiness independent for $mode with live sales flag $enabled',
  async ({ mode, enabled, paused, valid }) => {
    const result = await getOperationalReadiness({
      browserBindingDetected: false,
      knowledgebaseBindingDetected: false,
      env: {
        DODO_PAYMENTS_ENVIRONMENT: mode,
        DODO_LIVE_CHECKOUT_ENABLED: enabled,
        DODO_PAYMENTS_API_KEY: 'fixture',
        DODO_PAYMENTS_WEBHOOK_KEY: 'fixture',
        DODO_PAYMENTS_RETURN_URL: 'https://rolepatch.com/pricing',
        DODO_PRODUCT_STARTER: 'starter',
        DODO_PRODUCT_PRO: 'pro',
        DODO_PRODUCT_BULK: 'bulk',
      },
    });
    expect(result.items.find((i) => i.id === 'payment-webhook')?.status).toBe(
      valid ? 'ready' : 'needs_setup'
    );
    const checkout = result.items.find((i) => i.id === 'payment-checkout');
    expect(checkout?.status).toBe(valid && !paused ? 'ready' : 'needs_setup');
    if (paused) {
      expect(checkout?.detail).toContain('paused');
      expect(checkout?.detail).not.toContain('incomplete');
      expect(checkout?.nextStep).toContain('Keep checkout paused');
      expect(checkout?.nextStep).toContain('DODO_LIVE_CHECKOUT_ENABLED=true');
    } else {
      expect(checkout?.detail).not.toContain('paused');
      if (!valid) expect(checkout?.detail).toContain('test or live mode');
    }
  }
);

it.each([
  ['DODO_PAYMENTS_API_KEY', ' ', 'payment API access'],
  ['DODO_PAYMENTS_RETURN_URL', '', 'the return URL'],
  ['DODO_PAYMENTS_WEBHOOK_KEY', ' ', 'webhook verification'],
  ['DODO_PRODUCT_BULK', ' pro-fixture ', 'unique pack IDs'],
])('reports missing %s during a live hold without leaking values', async (field, value, label) => {
  const result = await getOperationalReadiness({
    env: {
      DODO_PAYMENTS_ENVIRONMENT: 'live_mode',
      DODO_PAYMENTS_API_KEY: 'api-fixture',
      DODO_PAYMENTS_WEBHOOK_KEY: 'webhook-fixture',
      DODO_PAYMENTS_RETURN_URL: 'https://example.com/fixture',
      DODO_PRODUCT_STARTER: 'starter-fixture',
      DODO_PRODUCT_PRO: 'pro-fixture',
      DODO_PRODUCT_BULK: 'bulk-fixture',
      [field]: value,
    },
  });
  const checkout = result.items.find((i) => i.id === 'payment-checkout');
  expect(checkout?.status).toBe('needs_setup');
  expect(checkout?.detail).toContain('paused');
  expect(checkout?.detail).toContain(label);
  expect(checkout?.nextStep).toContain('Keep checkout paused');
  expect(checkout?.nextStep).toContain('DODO_LIVE_CHECKOUT_ENABLED=true');
  expect(JSON.stringify(checkout)).not.toContain('fixture');
});
