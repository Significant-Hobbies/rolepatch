import { act, render, renderHook, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { PublicPricingView } from '@/components/public-pricing-view';
import { PricingCards, usePricingCardsSourceState } from '@/components/pricing-cards';

const mockUseAuth = vi.fn(() => ({ isGuest: false }));
vi.mock('@/components/auth-provider', () => ({
  useAuth: () => mockUseAuth(),
}));

const mockSignInSocial = vi.fn();
vi.mock('@/lib/auth-client', () => ({
  authClient: {
    signIn: {
      social: (...args: unknown[]) => mockSignInSocial(...args),
    },
  },
}));

vi.mock('@/lib/foundry-monitoring', () => ({
  captureAuthFailure: vi.fn(),
}));

const mockFetch = vi.fn();

beforeEach(() => {
  mockUseAuth.mockReturnValue({ isGuest: false });
  mockSignInSocial.mockReset();
  mockFetch.mockReset();
  vi.stubGlobal('fetch', mockFetch);
});

describe('PricingCards', () => {
  it.each([true, false])(
    'directs visitors to a free tool while purchases are paused (guest %s)',
    (isGuest) => {
      mockUseAuth.mockReturnValue({ isGuest });
      render(<PublicPricingView balance={3} />);
      expect(screen.getByText(/Token purchases are paused/)).toBeVisible();
      expect(screen.getByRole('link', { name: 'Check resume keywords for free' })).toHaveAttribute(
        'href',
        '/tools/keywords'
      );
      expect(screen.queryByRole('button', { name: /Buy|Sign in to purchase/ })).toBeNull();
      expect(screen.queryByText(/Buy packs when needed|Popular/)).toBeNull();
      for (const [name, tokens, price] of [
        ['Starter', 10, '$5'],
        ['Pro', 30, '$12'],
        ['Bulk', 100, '$30'],
      ] as const) {
        const link = screen.getByRole('link', { name: `Request email alert for ${name}` });
        const draft = new URL(link.getAttribute('href') ?? '');
        expect(draft.protocol).toBe('mailto:');
        expect(draft.pathname).toBe('team@rolepatch.com');
        expect([...draft.searchParams]).toEqual([
          ['subject', `RolePatch pack alert - ${name}`],
          [
            'body',
            'Please email me once when the ' +
              name +
              ' pack (' +
              tokens +
              ' tokens for ' +
              price +
              ') is available.',
          ],
        ]);
      }
      expect(screen.getByText('Starter')).toBeVisible();
      expect(screen.getByText('Pro')).toBeVisible();
      expect(screen.getByText('Bulk')).toBeVisible();
      expect(mockFetch).not.toHaveBeenCalled();
      expect(mockSignInSocial).not.toHaveBeenCalled();
    }
  );

  it('keeps alert requests out of checkout and payment recovery', () => {
    const { rerender } = render(<PublicPricingView balance={0} purchaseMode="live_mode" />);
    function expectNoAlert() {
      expect(screen.queryByRole('link', { name: /email alert/ })).toBeNull();
      expect(screen.queryByText(/team@rolepatch.com/)).toBeNull();
    }
    expectNoAlert();
    rerender(<PublicPricingView balance={0} purchaseMode="test_mode" />);
    expectNoAlert();
    rerender(
      <PublicPricingView balance={0} payment={{ state: 'pending', paymentId: 'private' }} />
    );
    expectNoAlert();
    rerender(<PublicPricingView balance={3} payment={{ state: 'completed' }} />);
    expectNoAlert();
  });

  it('distinguishes a guest from a signed-in account with zero tokens', () => {
    mockUseAuth.mockReturnValue({ isGuest: true });
    const { rerender } = render(<PublicPricingView balance={0} />);
    expect(screen.getByText(/New accounts start with 3 free tokens/)).toBeVisible();
    expect(screen.queryByText('tokens remaining')).toBeNull();
    mockUseAuth.mockReturnValue({ isGuest: false });
    rerender(<PublicPricingView balance={0} />);
    expect(screen.getByText('tokens remaining').parentElement).toHaveTextContent(
      /^0\s*tokens remaining$/
    );
    rerender(<PublicPricingView balance={3} />);
    expect(screen.getByText('tokens remaining').parentElement).toHaveTextContent(
      /^3\s*tokens remaining$/
    );
    expect(mockFetch).not.toHaveBeenCalled();
  });

  it('explains apply-agent workflow pricing without subscription claims', () => {
    render(<PricingCards paymentVerified={false} purchaseMode="live_mode" />);

    expect(screen.getByText('Free reviewed workflow')).toBeDefined();
    expect(screen.getByText(/Queue jobs, prepare packets, fill with the extension/i)).toBeDefined();
    expect(screen.getByText('Tokens fund AI work')).toBeDefined();
    expect(screen.getByText(/tailoring, cover letters, fit scoring/i)).toBeDefined();
    expect(screen.getByText('No subscription')).toBeDefined();
    expect(screen.getByText(/does not become unattended bulk apply/i)).toBeDefined();
  });

  it('shows safe checkout failure copy without raw provider details', async () => {
    const user = userEvent.setup();
    mockFetch.mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          error: 'Checkout is temporarily unavailable. Try again in a few minutes.',
          detail: { reason: 'provider_unavailable', retryable: true },
        }),
        { status: 502, headers: { 'content-type': 'application/json' } }
      )
    );

    render(<PricingCards paymentVerified={false} purchaseMode="live_mode" />);

    await user.click(screen.getAllByRole('button', { name: 'Buy' })[0]);

    expect(
      await screen.findByText('Checkout is temporarily unavailable. Try again in a few minutes.')
    ).toBeDefined();
    expect(screen.queryByText(/provider_unavailable/i)).toBeNull();
    expect(screen.queryByText(/Dodo/i)).toBeNull();
    expect(mockFetch).toHaveBeenCalledWith('/api/checkout', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ packId: 'starter' }),
    });
  });

  it('prompts guests to sign in before checkout', async () => {
    const user = userEvent.setup();
    mockUseAuth.mockReturnValue({ isGuest: true });
    mockSignInSocial.mockResolvedValueOnce({
      data: { redirect: true, url: 'https://accounts.google.com/' },
    });

    render(<PricingCards paymentVerified={false} purchaseMode="live_mode" />);

    await user.click(screen.getAllByRole('button', { name: 'Sign in to purchase' })[0]);

    expect(mockFetch).not.toHaveBeenCalled();
    expect(mockSignInSocial).toHaveBeenCalledWith({
      provider: 'google',
      callbackURL: '/pricing',
    });
  });
});

it('lets buyers recheck only the pending transaction and removes stale notices when it settles', () => {
  const { rerender } = render(
    <PublicPricingView balance={3} payment={{ state: 'pending', paymentId: 'pay_next' }} />
  );
  expect(screen.getByRole('status')).toHaveTextContent('Waiting for payment confirmation');
  expect(screen.getByRole('link', { name: 'Check again' })).toHaveAttribute(
    'href',
    '/pricing?payment_id=pay_next'
  );
  expect(screen.queryByText(/Payment successful/)).toBeNull();
  rerender(<PublicPricingView balance={13} payment={{ state: 'completed' }} />);
  expect(screen.queryByRole('link', { name: 'Check again' })).toBeNull();
  expect(screen.getByText(/Payment successful/)).toBeDefined();
  rerender(<PublicPricingView balance={3} payment={{ state: 'refunded' }} />);
  expect(screen.queryByText(/Payment successful/)).toBeNull();
  expect(screen.getByRole('status')).toHaveTextContent('This payment was refunded.');
  expect(mockFetch).not.toHaveBeenCalled();
});

it('resumes the exact payment after sign-in without showing a false zero balance or another purchase', async () => {
  const user = userEvent.setup();
  mockUseAuth.mockReturnValue({ isGuest: true });
  let finishSignIn!: (result: unknown) => void;
  mockSignInSocial.mockReturnValueOnce(
    new Promise((resolve) => {
      finishSignIn = resolve;
    })
  );
  render(
    <PublicPricingView
      balance={0}
      payment={{ state: 'sign-in', paymentId: 'pay_next', unconfirmed: true }}
    />
  );
  expect(screen.queryByText(/tokens remaining/)).toBeNull();
  expect(screen.queryByText(/Sign in to purchase/)).toBeNull();
  await user.dblClick(screen.getByRole('button', { name: 'Sign in to check payment' }));
  expect(screen.getByRole('button', { name: 'Connecting to Google…' })).toBeDisabled();
  expect(mockSignInSocial).toHaveBeenCalledTimes(1);
  finishSignIn({ error: { message: 'Could not connect' } });
  expect(await screen.findByRole('alert')).toHaveTextContent('Sign-in failed. Try again.');
  expect(screen.getByRole('button', { name: 'Sign in to check payment' })).toBeEnabled();
  expect(mockSignInSocial).toHaveBeenCalledWith({
    provider: 'google',
    callbackURL: '/pricing?payment_id=pay_next&status=failed',
  });
  expect(mockFetch).not.toHaveBeenCalled();
});

it('blocks same-tick and post-resolution OAuth starts until the browser returns from Google', async () => {
  mockSignInSocial.mockResolvedValue({
    data: { redirect: true, url: 'https://accounts.google.com/' },
  });
  const { result } = renderHook(() =>
    usePricingCardsSourceState({ paymentVerified: false, resumePaymentId: 'pay_next' })
  );
  await act(async () => {
    await Promise.all([result.current.handleGuestSignIn(), result.current.handleGuestSignIn()]);
  });
  await act(async () => {
    await result.current.handleGuestSignIn();
  });
  expect(mockSignInSocial).toHaveBeenCalledTimes(1);
  expect(result.current.signingIn).toBe(true);
  act(() => {
    window.dispatchEvent(new PageTransitionEvent('pageshow', { persisted: true }));
  });
  expect(result.current.signingIn).toBe(false);
});

it('shows the pending check without inventing a balance before account sync', () => {
  render(
    <PublicPricingView balance={null} payment={{ state: 'pending', paymentId: 'pay_next' }} />
  );
  expect(screen.queryByText('tokens remaining')).toBeNull();
  expect(screen.getByRole('link', { name: 'Check again' })).toBeInTheDocument();
});
