import { getDodoMode, getProductId } from '@/lib/token-config';

// Only the mode crosses the server/client boundary. Checkout still enforces its own policy.
export function pricingMode(env: Record<string, string | undefined>) {
  const mode = getDodoMode(env.DODO_PAYMENTS_ENVIRONMENT);
  if (!mode || (mode === 'live_mode' && env.DODO_LIVE_CHECKOUT_ENABLED !== 'true')) return null;
  if (
    !env.DODO_PAYMENTS_API_KEY?.trim() ||
    !env.DODO_PAYMENTS_WEBHOOK_KEY?.trim() ||
    !env.DODO_PAYMENTS_RETURN_URL?.trim()
  )
    return null;
  return ['starter', 'pro', 'bulk'].every((id) => getProductId(id, env)) ? mode : null;
}
