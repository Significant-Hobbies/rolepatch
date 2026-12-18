import { act, renderHook } from '@testing-library/react';
import { expect, it } from 'vitest';
import { useBulletCheckPageSourceState } from '@/app/tools/bullet-check/page-state';

it('grades the sentence independently of list formatting', () => {
  const { result } = renderHook(useBulletCheckPageSourceState);
  const sentence = 'Worked on new payment infrastructure for the whole team';
  act(() => result.current.setText(sentence));
  const [plain] = result.current.bullets;
  expect(plain.score).toBe(60);
  for (const prefix of ['1. ', ' 12)\t', '(3) ', '• ', '- ', '* ']) {
    act(() => result.current.setText(prefix + sentence));
    expect(result.current.bullets).toEqual([plain]);
  }
});

it('ignores empty list items and preserves real metrics', () => {
  const { result } = renderHook(useBulletCheckPageSourceState);
  const sentence = 'Reduced average response time by 12.5% across mobile clients';
  act(() => result.current.setText(`1.\n2) ${sentence}\n (3)\n4)\n•`));
  expect(result.current.bullets.map((b) => b.raw)).toEqual([sentence]);
  expect(result.current.avg).toBe(100);
  act(() => result.current.setText('1.5 million requests served across all regions'));
  expect(result.current.bullets[0].raw).toMatch(/^1\.5 million/);
  expect(result.current.bullets[0].checks[0].ok).toBe(false);
  expect(result.current.bullets[0].checks[1].ok).toBe(true);
});
