import { render, screen } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import { SkillsRoadmapPanel } from '@/components/skills-roadmap';
import type { JobApplication, Resume } from '@/lib/types';

const session = vi.hoisted(() => ({ isGuest: false }));
vi.mock('@/components/auth-provider', () => ({ useAuth: () => session }));
vi.mock('@/lib/actions/skills-roadmap-action', () => ({
  getSkillsRoadmap: async () => ({ items: [], total_estimated_hours: 0, summary: 'Example plan' }),
}));
vi.mock('@/lib/local-storage', () => ({ localGetSkillsRoadmap: () => null }));

it('discloses the cost before initial generation and regeneration', async () => {
  const props = {
    job: { id: 'fixture' } as JobApplication,
    resume: { source: 'Example' } as Resume,
  };
  const { unmount } = render(<SkillsRoadmapPanel {...props} />);
  expect(screen.getByRole('button', { name: 'Plan my learning' })).toHaveAccessibleDescription(
    /1 token/
  );
  expect(await screen.findByRole('button', { name: 'Regenerate' })).toHaveAccessibleDescription(
    /1 token/
  );
  unmount();
  session.isGuest = true;
  render(<SkillsRoadmapPanel {...props} />);
  expect(screen.getByRole('button', { name: 'Plan my learning' })).toHaveAccessibleDescription(
    /no account tokens/i
  );
});
