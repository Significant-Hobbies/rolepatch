import { PricingCards } from './pricing-cards';
const FAQ = [
  {
    q: 'What can I do with tokens?',
    a: 'Tokens cover AI work: resume tailoring, cover letters, fit scoring, interview prep, outreach drafts, and bulk fit scoring. The reviewed apply-agent queue, packets, extension fill, and receipts are included.',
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
  payment,
}: {
  balance: number | null;
  payment?: Payment;
}) {
  'use no memo';
  return (
    <main className="performance-page max-w-4xl mx-auto px-6 py-16">
      <div className="text-center mb-12">
        <h1 className="font-serif text-4xl font-bold tracking-tight text-foreground">Get Tokens</h1>
        <p className="text-[var(--muted-foreground)] mt-3">
          Each token lets you tailor a resume, score job fit, generate interview stories, or write a
          cover letter.
        </p>
        {balance !== null && payment?.state !== 'sign-in' && (
          <div className="mt-5 inline-flex items-center gap-2 px-5 py-2.5 rounded-full bg-[var(--card)] border border-[var(--border)]">
            <span className="text-foreground font-black text-xl">{balance}</span>
            <span className="text-sm text-[var(--muted-foreground)]">tokens remaining</span>
          </div>
        )}
      </div>

      <PaymentStatus payment={payment} />
      <PricingCards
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
