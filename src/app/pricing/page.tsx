import type { Metadata } from 'next';
import { preload } from 'react-dom';

import { PublicPricingView } from '@/components/public-pricing-view';
import { getTokenBalance } from '@/lib/actions/token-actions';
import { getCurrentUserId } from '@/lib/auth-utils';
import { db } from '@/lib/db';
import { pricingMode } from '@/lib/pricing-mode';

export const dynamic = 'force-dynamic';

export const metadata: Metadata = {
  title: 'Pricing',
  description:
    'Token-based pricing for AI resume tailoring. Start with 3 free tokens. No subscription required.',
  alternates: { canonical: 'https://rolepatch.com/pricing' },
};

type SearchParams = Record<string, string | string[] | undefined>;

export default async function PricingPage({
  searchParams,
}: {
  searchParams: Promise<SearchParams>;
}) {
  preload('/fonts/space-grotesk-public-700.woff2', {
    as: 'font',
    type: 'font/woff2',
    crossOrigin: '',
  });
  const purchaseMode = pricingMode(process.env);
  const availability = purchaseMode ? ({ purchaseMode } as const) : {};
  const { payment_id: paymentId, status } = await searchParams;
  if (typeof paymentId !== 'string' || !/^pay_[A-Za-z0-9_-]{1,128}$/.test(paymentId)) {
    return <PublicPricingView {...availability} balance={await getTokenBalance()} />;
  }

  const userId = await getCurrentUserId();
  const unconfirmed = status === 'failed' || status === 'cancelled';
  if (!userId)
    return (
      <PublicPricingView
        {...availability}
        balance={0}
        payment={{ state: 'sign-in', paymentId, unconfirmed }}
      />
    );

  // Read the balance and signed webhook outcome from the same snapshot.
  // Redirect parameters can never confirm a payment or grant tokens.
  const { rows } = await db.execute({
    sql: `SELECT b.balance, p.status FROM token_balances b
          LEFT JOIN payments p ON p.user_id = b.user_id AND p.id = ?
          WHERE b.user_id = ?`,
    args: [paymentId, userId],
  });
  const balance = rows[0]?.balance == null ? null : Number(rows[0].balance);
  const settled = rows[0]?.status;
  if (settled === 'completed' || settled === 'refunded') {
    return <PublicPricingView {...availability} balance={balance} payment={{ state: settled }} />;
  }
  const state = unconfirmed ? 'unconfirmed' : 'pending';
  return <PublicPricingView {...availability} balance={balance} payment={{ state, paymentId }} />;
}
