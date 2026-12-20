import { PricingCards } from './pricing-cards';
const FAQ = [
  {
    q: 'What can I do with tokens?',
    a: 'In the signed-in workspace, you spend 1 token per tailored resume, refinement, cover letter, fit score, interview prep, outreach draft or skills roadmap. Regenerating a roadmap costs another token. If a refinement leaves your draft unchanged, the token is refunded. Bulk fit scoring costs 1 token per batch of up to 20 jobs.',
  },
  {
    q: 'Do tokens expire?',
    a: 'No. Tokens never expire -- use them whenever you need them.',
  },
  {
    q: 'Can I get a refund?',
    a: 'Yes. Contact us within 14 days of purchase for a full refund.',
  },
];

type Payment =
  | { state: 'completed' | 'refunded' }
  | { state: 'pending' | 'unconfirmed'; paymentId: string }
  | { state: 'sign-in'; paymentId: string; unconfirmed?: boolean };

export function PaymentStatus({ payment }: { payment?: Payment }) {
  return (
    <>
      {' '}
      {payment?.state === 'refunded' && (
        <p role="status" className="mb-8 text-center text-sm text-foreground">
          This payment was refunded.
        </p>
      )}
      {payment && 'paymentId' in payment && payment.state !== 'sign-in' && (
        <div
          role="status"
          className="mb-8 rounded-xl border border-[var(--border)] bg-[var(--card)] p-4 text-center text-sm text-foreground"
        >
          <p className="font-semibold">
            {payment.state === 'pending'
              ? 'Waiting for payment confirmation'
              : 'Payment not confirmed'}
          </p>
          <p className="mt-1">
            If you were charged, check again in a minute before buying another pack.
          </p>
          <a
            className="mt-1 inline-flex min-h-[44px] items-center px-3 font-semibold text-foreground underline underline-offset-4"
            href={`/pricing?payment_id=${encodeURIComponent(payment.paymentId)}${payment.state === 'unconfirmed' ? '&status=failed' : ''}`}
          >
            Check again
          </a>
        </div>
      )}
    </>
  );
}

export function PublicPricingView({
  balance,
  purchaseMode,
  payment,
}: {
  balance: number | null;
  purchaseMode?: 'live_mode' | 'test_mode' | null;
  payment?: Payment;
}) {
  'use no memo';
  return (
    <main className="performance-page max-w-4xl mx-auto px-6 py-16">
      <div className="text-center mb-12">
        <h1 className="font-serif text-4xl font-bold tracking-tight text-foreground">
          {purchaseMode ? 'Get Tokens' : 'Token pricing'}
        </h1>
        <p className="text-[var(--muted-foreground)] mt-3">
          Check keywords free without signing in. Sign in to tailor your resume with AI. New
          accounts start with 3 free tokens.
        </p>
      </div>

      <PaymentStatus payment={payment} />
      <PricingCards
        purchaseMode={purchaseMode}
        balance={balance}
        showPackAlerts={!purchaseMode && !payment}
        paymentVerified={payment?.state === 'completed'}
        resumeUnconfirmed={payment?.state === 'sign-in' && payment.unconfirmed}
        resumePaymentId={payment?.state === 'sign-in' ? payment.paymentId : undefined}
      />

      {/* FAQ */}
      <div className="mt-20 space-y-4 max-w-2xl mx-auto">
        <h2 className="font-serif text-2xl font-bold text-center text-foreground mb-8">FAQ</h2>
        {FAQ.map((faq) => (
          <div
            key={faq.q}
            className="border border-[var(--border)] rounded-xl p-5 bg-[var(--card)]"
          >
            <h3 className="font-bold text-foreground text-sm">{faq.q}</h3>
            <p className="text-sm text-[var(--muted-foreground)] mt-1.5 leading-relaxed">{faq.a}</p>
          </div>
        ))}
      </div>
    </main>
  );
}
