import DodoPayments from 'dodopayments';
import { headers } from 'next/headers';
import type { NextRequest } from 'next/server';
import { NextResponse } from 'next/server';

import { getAuth } from '@/lib/auth';
import { saveLiveSession } from '@/lib/live-checkout';
import { db } from '@/lib/db';
import { getDodoMode, getProductId, isLiveCheckoutPaused, isTokenPack } from '@/lib/token-config';

const checkoutStatus = {
  not_configured: 503,
  account_unavailable: 503,
  account_mismatch: 409,
  provider_unavailable: 502,
} as const;

type CheckoutErrorReason = keyof typeof checkoutStatus;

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
    bearerToken: process.env.DODO_PAYMENTS_API_KEY.trim(),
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
      { status: checkoutStatus[error.reason] }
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

// A valid Better Auth session can precede the app's lazy account sync.
// Do not transfer an old account by email or reset a spent balance.
async function prepareBuyer(id: string, email: string) {
  try {
    const [, , result] = await db.batch([
      {
        sql: 'INSERT INTO users (id, email) VALUES (?, ?) ON CONFLICT DO NOTHING',
        args: [id, email],
      },
      {
        sql: `INSERT INTO token_balances (user_id)
              SELECT id FROM users WHERE id = ? AND email = ?
              ON CONFLICT(user_id) DO NOTHING`,
        args: [id, email],
      },
      {
        sql: `SELECT 1 AS ready FROM users u JOIN token_balances b ON b.user_id = u.id
              WHERE u.id = ? AND u.email = ?`,
        args: [id, email],
      },
    ]);
    if (result.rows[0]?.ready === 1) return;
  } catch {
    // Never log raw database failures, which can contain account details.
    console.error('[checkout] token balance preparation failed');
    throw new CheckoutServiceError(
      'account_unavailable',
      'We could not prepare your token balance. Please try again later.',
      true
    );
  }
  throw new CheckoutServiceError(
    'account_mismatch',
    'We could not match your token balance to this account. Contact support before buying tokens.',
    false
  );
}

function selectedPack(body: unknown) {
  return typeof body === 'object' && body !== null && 'packId' in body
    ? (body as { packId?: unknown }).packId
    : undefined;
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
  const packId = selectedPack(body);
  if (typeof packId !== 'string' || !isTokenPack(packId)) {
    return NextResponse.json({ error: 'Invalid pack' }, { status: 400 });
  }

  const productId = getProductId(packId);
  if (isLiveCheckoutPaused(process.env)) {
    return checkoutErrorResponse(
      new CheckoutServiceError(
        'not_configured',
        'Purchases are paused. No payment was taken.',
        false
      )
    );
  }
  if (!productId) {
    return checkoutErrorResponse(
      new CheckoutServiceError(
        'not_configured',
        'Checkout is not configured yet. Please try again later.',
        false
      )
    );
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
    await prepareBuyer(userId, email);
    const checkoutSession = await client.checkoutSessions.create({
      product_cart: [{ product_id: productId, quantity: 1 }],
      customer: { email, name: name ?? '' },
      return_url: process.env.DODO_PAYMENTS_RETURN_URL.trim(),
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
    if (environment === 'live_mode') {
      await saveLiveSession(checkoutSession.session_id, userId, productId);
    }
    return NextResponse.json({ checkout_url: checkoutSession.checkout_url });
  } catch (error) {
    return checkoutErrorResponse(error);
  }
}
