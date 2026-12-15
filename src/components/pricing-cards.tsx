'use client';

import { PricingCardsView } from './pricing-cards-view';

import { useState } from 'react';

import { useAuth } from '@/components/auth-provider';
import { authClient } from '@/lib/auth-client';
import { captureAuthFailure } from '@/lib/foundry-monitoring';

export function usePricingCardsSourceState({
  paymentVerified,
  resumePaymentId,
}: {
  paymentVerified: boolean;
  resumePaymentId?: string;
}) {
  const { isGuest } = useAuth();
  const [loadingPack, setLoadingPack] = useState<string | null>(null);
  const [signingIn, setSigningIn] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function handleBuy(packId: string) {
    setError(null);
    setLoadingPack(packId);
    try {
      const res = await fetch('/api/checkout', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ packId }),
      });
      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        throw new Error(data.error || 'Checkout failed');
      }
      const { checkout_url } = await res.json();
      window.location.href = checkout_url;
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Something went wrong');
      setLoadingPack(null);
    }
  }

  function handleGuestSignIn() {
    if (signingIn) return;
    setSigningIn(true);
    setError(null);
    authClient.signIn
      .social({
        provider: 'google',
        callbackURL: resumePaymentId
          ? `/pricing?payment_id=${encodeURIComponent(resumePaymentId)}`
          : '/pricing',
      })
      .then((result) => {
        if (result?.error) {
          setError('Sign-in failed. Try again.');
          captureAuthFailure({
            projectSlug: 'resume-tailor',
            provider: 'google',
            stage: 'signin',
            reason: result.error.message ?? 'Google sign-in failed',
            source: 'pricing-cards',
          });
        }
      })
      .catch((error: unknown) => {
        setError('Sign-in failed. Try again.');
        captureAuthFailure({
          projectSlug: 'resume-tailor',
          provider: 'google',
          stage: 'signin',
          reason: error instanceof Error ? error.message : 'Google sign-in failed',
          source: 'pricing-cards',
        });
      })
      .finally(() => setSigningIn(false));
  }

  return {
    signingIn,
    paymentVerified,
    resumingPayment: Boolean(resumePaymentId),
    error,
    isGuest,
    handleGuestSignIn,
    handleBuy,
    loadingPack,
  };
}

export function PricingCards(props: Parameters<typeof usePricingCardsSourceState>[0]) {
  return <PricingCardsView {...usePricingCardsSourceState(props)} />;
}
