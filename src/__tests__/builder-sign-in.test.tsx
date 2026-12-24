import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import SignInPage from '@/app/sign-in/page';

vi.mock('@/lib/workspace-access', () => ({ hasWorkspaceSession: async () => false }));
vi.mock('@/components/workspace-sign-in', () => ({
  WorkspaceSignIn: ({ returnTo }: { returnTo: string }) => (
    <button type="button">{returnTo}</button>
  ),
}));

afterEach(cleanup);

it('offers a public keyword check at builder sign-in without forwarding the return URL', async () => {
  const returnTo = '/resume-builder?from=example';
  render(await SignInPage({ searchParams: Promise.resolve({ returnTo }) }));
  expect(screen.getByRole('button', { name: returnTo })).toBeVisible();
  const link = screen.getByRole('link', { name: /check résumé keywords/i });
  expect(link).toHaveAttribute('href', '/tools/keywords');
  expect(link).toHaveAttribute('referrerpolicy', 'no-referrer');
});

it('leaves other workspace sign-ins focused on their original destination', async () => {
  const returnTo = '/jobs';
  render(await SignInPage({ searchParams: Promise.resolve({ returnTo }) }));
  expect(screen.getByRole('button', { name: returnTo })).toBeVisible();
  expect(screen.queryByRole('link', { name: /check résumé keywords/i })).toBeNull();
});
