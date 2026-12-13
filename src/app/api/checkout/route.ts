import DodoPayments from 'dodopayments';
import { headers } from 'next/headers';
import type { NextRequest } from 'next/server';
import { NextResponse } from 'next/server';

import { getAuth } from '@/lib/auth';
import { getDodoMode, getProductId } from '@/lib/token-config';

type CheckoutErrorReason = 'not_configured' | 'provider_unavailable';

class CheckoutServiceError extends Error {
  reason: CheckoutErrorReason;
  retryable: boolean;

  constructor(reason: CheckoutErrorReason, message: string, retryable: boolean) {
    super(message);
    this.name = 'CheckoutServiceError';
    this.reason = reason;
    this.retryable = retryable;
  }
}

function getClient() {
  const environment = getDodoMode(process.env.DODO_PAYMENTS_ENVIRONMENT);
  if (
    !environment ||
    !process.env.DODO_PAYMENTS_API_KEY?.trim() ||
    !process.env.DODO_PAYMENTS_WEBHOOK_KEY?.trim()
  ) {
    throw new CheckoutServiceError(
      'not_configured',
      'Checkout is not configured yet. Please try again later.',
      false
    );
  }
  const client = new DodoPayments({
    bearerToken: process.env.DODO_PAYMENTS_API_KEY,
    environment,
  });
  return { client, environment };
}

function checkoutErrorResponse(error: unknown) {
  if (error instanceof CheckoutServiceError) {
    return NextResponse.json(
      {
        error: error.message,
        detail: { reason: error.reason, retryable: error.retryable },
      },
      { status: error.reason === 'not_configured' ? 503 : 502 }
    );
  }

  return NextResponse.json(
    {
      error: 'Checkout is temporarily unavailable. Try again in a few minutes.',
      detail: { reason: 'provider_unavailable', retryable: true },
    },
    { status: 502 }
  );
}

export async function POST(request: NextRequest) {
  const session = await getAuth().api.getSession({ headers: await headers() });
  if (!session?.user?.id || !session.user.email) {
    return NextResponse.json({ error: 'Not authenticated' }, { status: 401 });
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: 'Invalid JSON' }, { status: 400 });
  }
  const packId =
    typeof body === 'object' && body !== null && 'packId' in body
      ? (body as { packId?: unknown }).packId
      : undefined;
  if (typeof packId !== 'string') {
    return NextResponse.json({ error: 'Invalid pack' }, { status: 400 });
  }

  const productId = getProductId(packId);
  if (!productId) {
    return NextResponse.json({ error: 'Invalid pack' }, { status: 400 });
  }

  const { id: userId, email, name } = session.user;

  try {
    if (!process.env.DODO_PAYMENTS_RETURN_URL?.trim()) {
      throw new CheckoutServiceError(
        'not_configured',
        'Checkout is not configured yet. Please try again later.',
        false
      );
    }

    const { client, environment } = getClient();
    const checkoutSession = await client.checkoutSessions.create({
      product_cart: [{ product_id: productId, quantity: 1 }],
      customer: { email, name: name ?? '' },
      return_url: process.env.DODO_PAYMENTS_RETURN_URL,
      metadata: { user_id: userId, rolepatch_mode: environment },
    });

    if (
      !checkoutSession.checkout_url ||
      new URL(checkoutSession.checkout_url).protocol !== 'https:'
    ) {
      throw new CheckoutServiceError(
        'provider_unavailable',
        'Checkout is temporarily unavailable. Try again in a few minutes.',
        true
      );
    }
    return NextResponse.json({ checkout_url: checkoutSession.checkout_url });
  } catch (error) {
    return checkoutErrorResponse(error);
  }
}
