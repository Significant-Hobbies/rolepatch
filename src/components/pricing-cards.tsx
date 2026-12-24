'use client';

import { PricingCardsView } from './pricing-cards-view';

import { useEffect, useRef, useState } from 'react';

import { useAuth } from '@/components/auth-provider';
import { authClient } from '@/lib/auth-client';
import { captureAuthFailure } from '@/lib/foundry-monitoring';

export function usePricingCardsSourceState({
  paymentVerified,
  resumePaymentId,
  resumeUnconfirmed,
}: {
  paymentVerified: boolean;
  resumePaymentId?: string;
  resumeUnconfirmed?: boolean;
}) {
  const { isGuest } = useAuth();
  const [loadingPack, setLoadingPack] = useState<string | null>(null);
  const signInStarted = useRef(false);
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

  useEffect(() => {
    // A buyer can navigate back from Google into a cached checkout page.
    function onPageShow(event: PageTransitionEvent) {
      if (event.persisted) {
        signInStarted.current = false;
        setSigningIn(false);
      }
    }
    window.addEventListener('pageshow', onPageShow);
    return () => window.removeEventListener('pageshow', onPageShow);
  }, []);

  async function handleGuestSignIn() {
    if (signInStarted.current) return;
    signInStarted.current = true;
    setSigningIn(true);
    setError(null);
    try {
      const result = await authClient.signIn.social({
        provider: 'google',
        callbackURL: resumePaymentId
          ? `/pricing?payment_id=${encodeURIComponent(resumePaymentId)}${resumeUnconfirmed ? '&status=failed' : ''}`
          : '/pricing',
      });
      // Better Auth starts navigation before its promise settles.
      if (!result?.error && result?.data?.redirect && result.data.url) return;
      throw new Error(result?.error?.message ?? 'Google sign-in failed');
    } catch (error) {
      signInStarted.current = false;
      setSigningIn(false);
      setError('Sign-in failed. Try again.');
      captureAuthFailure({
        projectSlug: 'resume-tailor',
        provider: 'google',
        stage: 'signin',
        reason: error instanceof Error ? error.message : 'Google sign-in failed',
        source: 'pricing-cards',
      });
    }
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

export function PricingCards({
  balance,
  purchaseMode,
  showPackAlerts,
  ...props
}: Parameters<typeof usePricingCardsSourceState>[0] & {
  showPackAlerts?: boolean;
  balance?: number | null;
  purchaseMode?: 'live_mode' | 'test_mode' | null;
}) {
  return (
    <PricingCardsView
      {...usePricingCardsSourceState(props)}
      showPackAlerts={showPackAlerts}
      balance={balance}
      purchaseMode={purchaseMode}
    />
  );
}
