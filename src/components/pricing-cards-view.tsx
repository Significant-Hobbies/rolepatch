import { Button } from '@saas-maker/ui/components/button';
import type { usePricingCardsSourceState } from './pricing-cards';

const TOKEN_PACKS = [
  {
    id: 'starter' as const,
    name: 'Starter',
    tokens: 10,
    priceLabel: '$5',
    perToken: '$0.50',
  },
  {
    id: 'pro' as const,
    name: 'Pro',
    tokens: 30,
    priceLabel: '$12',
    perToken: '$0.40',
    featured: true,
  },
  {
    id: 'bulk' as const,
    name: 'Bulk',
    tokens: 100,
    priceLabel: '$30',
    perToken: '$0.30',
  },
];

function PackAlert({ pack }: { pack: (typeof TOKEN_PACKS)[number] }) {
  const subject = `RolePatch pack alert - ${pack.name}`;
  const body = `Please email me once when the ${pack.name} pack (${pack.tokens} tokens for ${pack.priceLabel}) is available.`;
  return (
    <a
      className="inline-flex min-h-[44px] items-center justify-center rounded-lg border border-[var(--border)] px-2 text-center text-sm font-semibold text-foreground hover:bg-muted"
      aria-label={`Request email alert for ${pack.name}`}
      href={`mailto:team@rolepatch.com?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(body)}`}
    >
      Request email alert
    </a>
  );
}

function PaymentSignIn(view: ReturnType<typeof usePricingCardsSourceState>) {
  return (
    <div className="mx-auto max-w-md rounded-xl border border-[var(--border)] bg-[var(--card)] p-4 text-center text-sm text-foreground">
      <p>Sign in with the account you used at checkout to check your payment and token balance.</p>
      <Button
        type="button"
        disabled={view.signingIn}
        className="mt-3 min-h-[44px]"
        onClick={view.handleGuestSignIn}
      >
        {view.signingIn ? 'Connecting to Google…' : 'Sign in to check payment'}
      </Button>
      {view.error && (
        <p role="alert" className="mt-3">
          {view.error}
        </p>
      )}
    </div>
  );
}

function AccountBalance({ balance }: { balance?: number | null }) {
  if (balance == null) return null;
  return (
    <div className="mb-8 text-center">
      <div className="inline-flex items-center gap-2 px-5 py-2.5 rounded-full bg-[var(--card)] border border-[var(--border)]">
        <span className="text-foreground font-black text-xl">{balance}</span>
        <span className="text-sm text-[var(--muted-foreground)]">tokens remaining</span>
      </div>
    </div>
  );
}

export function PurchaseNotice({ mode }: { mode?: 'live_mode' | 'test_mode' | null }) {
  return (
    <>
      {!mode && (
        <div className="mb-8 rounded-xl border border-[var(--border)] bg-[var(--card)] px-5 py-4 text-center">
          <p className="text-sm font-medium text-foreground">
            Token purchases are paused. You can still use your existing tokens.
          </p>
          <a
            className="mt-1 inline-flex min-h-[44px] items-center text-sm font-semibold text-foreground underline underline-offset-4"
            href="/tools/keywords"
          >
            Check resume keywords for free
          </a>
        </div>
      )}
      {mode === 'test_mode' && (
        <p className="mb-8 text-center">Test checkout only. No real payments.</p>
      )}
    </>
  );
}

export function PricingCardsView(
  view: ReturnType<typeof usePricingCardsSourceState> & {
    showPackAlerts?: boolean;
    balance?: number | null;
    purchaseMode?: 'live_mode' | 'test_mode' | null;
  }
) {
  'use no memo';
  if (view.resumingPayment) return <PaymentSignIn {...view} />;
  return (
    <div>
      {!view.isGuest && <AccountBalance balance={view.balance} />}
      {view.paymentVerified && (
        <div className="mb-8 p-4 rounded-xl border border-green-500/30 bg-[var(--accent)]/10 text-center">
          <p role="status" className="text-foreground font-medium text-sm">
            Payment successful! Your tokens have been added to your account.
          </p>
        </div>
      )}

      {view.error && (
        <div className="mb-8 p-4 rounded-xl border border-red-500/30 bg-red-500/10 text-center">
          <p className="text-red-400 text-sm">{view.error}</p>
        </div>
      )}

      <PurchaseNotice mode={view.purchaseMode} />
      <div className="mb-8 grid gap-3 md:grid-cols-3">
        {[
          {
            title: 'Free reviewed workflow',
            detail:
              'Queue jobs, prepare packets, fill with the extension, and record receipts without spending tokens.',
          },
          {
            title: 'Tokens fund AI work',
            detail:
              'Signed-in tailoring, cover letters, fit scoring, interview prep, outreach drafts and skills roadmaps use tokens.',
          },
          {
            title: 'No subscription',
            detail:
              'Each pack is a one-time purchase. Guarded submit stays review-first and does not become unattended bulk apply.',
          },
        ].map((item) => (
          <div
            key={item.title}
            className="rounded-xl border border-[var(--border)] bg-muted/20 p-4"
          >
            <p className="text-[10px] font-black uppercase tracking-widest text-[var(--muted-foreground)]">
              {item.title}
            </p>
            <p className="mt-2 text-sm text-[var(--muted-foreground)]">{item.detail}</p>
          </div>
        ))}
      </div>

      {view.showPackAlerts && !view.purchaseMode && (
        <p className="mx-auto mb-4 max-w-lg text-center text-sm text-[var(--muted-foreground)]">
          Choose a pack to open an email draft. Send it to team@rolepatch.com for a one-time alert.
          No resume or payment details needed.
        </p>
      )}
      <div className="grid grid-cols-1 md:grid-cols-3 gap-5">
        {TOKEN_PACKS.map((pack) => (
          <div
            key={pack.id}
            className={`relative rounded-xl border p-6 flex flex-col transition-colors ${
              view.purchaseMode && pack.featured
                ? 'border-[var(--accent)]/50 bg-[var(--accent)]/5'
                : 'border-[var(--border)] bg-[var(--card)] hover:border-[var(--muted-foreground)]/30'
            }`}
          >
            <h3 className="text-lg font-bold text-foreground">{pack.name}</h3>
            <div className="mt-3">
              <span className="text-3xl font-black text-foreground">{pack.priceLabel}</span>
            </div>
            <p className="text-sm text-[var(--muted-foreground)] mt-1">
              {pack.tokens} tokens &middot; {pack.perToken} each
            </p>

            <div className="mt-6 flex-1" />

            {!view.purchaseMode ? (
              view.showPackAlerts && <PackAlert pack={pack} />
            ) : view.isGuest ? (
              <Button
                variant="ghost"
                onClick={view.handleGuestSignIn}
                className="w-full min-h-[44px] py-2.5 rounded-lg text-sm font-medium border border-[var(--border)] text-[var(--muted-foreground)] hover:border-[var(--muted-foreground)] hover:text-foreground transition-colors"
              >
                Sign in to purchase
              </Button>
            ) : (
              <Button
                variant="ghost"
                onClick={() => view.handleBuy(pack.id)}
                disabled={view.loadingPack !== null}
                className={`w-full min-h-[44px] py-2.5 rounded-lg text-sm font-medium transition-colors disabled:opacity-40 ${
                  pack.featured
                    ? 'bg-[var(--accent)] text-white hover:bg-[var(--accent)]/90'
                    : 'bg-white text-gray-900 hover:bg-gray-200'
                }`}
              >
                {view.loadingPack === pack.id ? 'Redirecting...' : 'Buy'}
              </Button>
            )}
          </div>
        ))}
      </div>
    </div>
  );
}
