import { describe, expect, it } from 'vitest';
import { pricingMode } from '@/lib/pricing-mode';

const configured = {
  DODO_PAYMENTS_ENVIRONMENT: 'live_mode',
  DODO_PRODUCT_STARTER: 'sample-1',
  DODO_PRODUCT_PRO: 'sample-2',
  DODO_PRODUCT_BULK: 'sample-3',
  DODO_PAYMENTS_RETURN_URL: 'https://example.com/pricing',
  DODO_PAYMENTS_API_KEY: 'fixture',
  DODO_PAYMENTS_WEBHOOK_KEY: 'fixture',
};

describe('pack availability on the pricing page', () => {
  it('requires a deliberate live opt-in', () => {
    expect(pricingMode({})).toBeNull();
    expect(pricingMode(configured)).toBeNull();
    expect(pricingMode({ ...configured, DODO_LIVE_CHECKOUT_ENABLED: 'TRUE' })).toBeNull();
    expect(pricingMode({ ...configured, DODO_LIVE_CHECKOUT_ENABLED: 'true' })).toBe('live_mode');
  });
  it('keeps sandbox identification separate', () => {
    expect(pricingMode({ ...configured, DODO_PAYMENTS_ENVIRONMENT: 'test_mode' })).toBe(
      'test_mode'
    );
  });
  it.each(Object.keys(configured))('hides incomplete setups missing %s', (name) => {
    expect(
      pricingMode({ ...configured, DODO_LIVE_CHECKOUT_ENABLED: 'true', [name]: ' ' })
    ).toBeNull();
  });
  it('rejects ambiguous pack IDs', () => {
    expect(
      pricingMode({
        ...configured,
        DODO_LIVE_CHECKOUT_ENABLED: 'true',
        DODO_PRODUCT_PRO: 'sample-1',
      })
    ).toBeNull();
  });
});
