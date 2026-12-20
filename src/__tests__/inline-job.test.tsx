import { fireEvent, render, screen } from '@testing-library/react';
import { expect, it } from 'vitest';

import { calculateATSScore } from '@/lib/ats-score';

it.each(['ats-check', 'word-count'])('compares the current %s input locally', async (tool) => {
  const { default: Entry } =
    tool === 'ats-check'
      ? await import('@/app/tools/ats-check/page')
      : await import('@/app/tools/word-count/page');
  render(<Entry />);
  const resume = screen.getByRole('textbox');
  const change = (field: HTMLElement, value: string) =>
    fireEvent.change(field, { target: { value } });
  change(resume, 'Python');
  fireEvent.click(screen.getByRole('button', { name: 'Check against a job' }));
  const job = screen.getByLabelText('Job description');
  const compare = screen.getByRole('button', { name: 'Compare keywords' });
  expect(compare).toBeDisabled();
  change(job, 'the and');
  fireEvent.click(compare);
  expect(screen.getByText(/No keywords found/)).toBeVisible();
  change(resume, 'JavaScript and NoSQL');
  change(job, 'Java and SQL');
  fireEvent.click(compare);
  expect(screen.getByText('0 of 2 keywords matched')).toBeVisible();
  expect(screen.getByText(/java, sql/i)).toBeVisible();
  expect(screen.queryByText(/contains all the terms/)).toBeNull();
  change(resume, 'Python');
  const role = 'Python Docker Kubernetes';
  change(job, role);
  expect(screen.queryByText(/No keywords found/)).toBeNull();
  fireEvent.click(compare);
  const result = calculateATSScore('Python', role);
  expect(
    screen.getByText(`${result.matchedKeywords.length} of ${result.totalKeywords} keywords matched`)
  ).toBeVisible();
  expect(screen.getByRole('status').textContent).toMatch(/docker/i);
  change(resume, 'Python Docker');
  expect(screen.queryByText(/keywords matched/)).toBeNull();
  expect(job).toHaveValue(role);
  fireEvent.click(compare);
  fireEvent.click(screen.getByRole('button', { name: 'Clear job' }));
  expect(job).toHaveValue('');
  expect(resume).toHaveValue('Python Docker');
  change(job, role);
  change(resume, ' ');
  expect(screen.queryByLabelText('Job description')).toBeNull();
  change(resume, 'Another resume');
  fireEvent.click(screen.getByRole('button', { name: 'Check against a job' }));
  expect(screen.getByLabelText('Job description')).toHaveValue('');
});
