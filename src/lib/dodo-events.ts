import { getDodoMode, getTokensForProduct } from '@/lib/token-config';

const currencies = new Set(Intl.supportedValuesOf('currency'));

export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isId(value: unknown): value is string {
  return typeof value === 'string' && value.length > 0 && value.trim() === value;
}

function isMinorAmount(amount: unknown): amount is number {
  return typeof amount === 'number' && Number.isSafeInteger(amount) && amount >= 0;
}

// The endpoint signing key isolates environments. New checkouts also carry
// RolePatch's own mode marker. Older signed payments do not have this field.
export function matchesCheckoutMode(marker: unknown) {
  if (marker === undefined) return true;
  const mode = getDodoMode(process.env.DODO_PAYMENTS_ENVIRONMENT);
  return mode !== null && marker === mode;
}

function hasDiscount(data: Record<string, unknown>) {
  return (
    isId(data.discount_id) ||
    (Array.isArray(data.discounts) &&
      data.discounts.some((d) => isRecord(d) && isId(d.discount_id)))
  );
}

function parseSinglePack(cart: unknown) {
  if (!Array.isArray(cart) || cart.length !== 1) return null;
  const [item] = cart;
  if (!isRecord(item) || item.quantity !== 1 || !isId(item.product_id)) return null;
  const tokensToGrant = getTokensForProduct(item.product_id);
  if (!tokensToGrant) return null;
  return { productId: item.product_id, tokensToGrant };
}

function paymentTotal(data: Record<string, unknown>) {
  const { total_amount: totalAmount, currency } = data;
  // Dodo supplies the tax-inclusive amount in the buyer's currency. A fixed
  // comparison against the USD display price would reject localized orders.
  if (typeof currency !== 'string' || !currencies.has(currency)) return null;
  if (!isMinorAmount(totalAmount) || (totalAmount === 0 && !hasDiscount(data))) return null;
  return { totalAmount, currency };
}

export function parsePackPayment(data: unknown) {
  if (!isRecord(data) || !isId(data.payment_id)) return null;
  if (data.payload_type !== undefined && data.payload_type !== 'Payment') return null;
  if (data.status != null && data.status !== 'succeeded') return null;
  const { metadata } = data;
  if (
    !isRecord(metadata) ||
    !isId(metadata.user_id) ||
    !matchesCheckoutMode(metadata.rolepatch_mode)
  )
    return null;
  const pack = parseSinglePack(data.product_cart);
  const total = paymentTotal(data);
  if (!pack || !total) return null;
  return { paymentId: data.payment_id, userId: metadata.user_id, ...pack, ...total };
}

export function parseRefund(data: unknown) {
  if (!isRecord(data) || !isId(data.payment_id) || !isId(data.refund_id)) return null;
  if (data.payload_type !== undefined && data.payload_type !== 'Refund') return null;
  if (data.status !== 'succeeded' || typeof data.is_partial !== 'boolean') return null;
  if (isRecord(data.metadata) && !matchesCheckoutMode(data.metadata.rolepatch_mode)) return null;
  if (data.amount != null && !isMinorAmount(data.amount)) return null;
  if (
    data.currency != null &&
    (typeof data.currency !== 'string' || !currencies.has(data.currency))
  )
    return null;
  return {
    paymentId: data.payment_id,
    partial: data.is_partial,
    amount: data.amount,
    currency: data.currency,
  };
}
