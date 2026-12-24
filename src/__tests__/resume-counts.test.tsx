import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';

import AtsCheckPage from '@/app/tools/ats-check/page';
import WordCountPage from '@/app/tools/word-count/page';

function paste(value: string) {
  fireEvent.change(screen.getByRole('textbox'), { target: { value } });
}

function stat(label: string) {
  return screen.getByText(label).nextElementSibling?.textContent;
}

describe('resume text counts', () => {
  it('keeps punctuation within terms and excludes standalone marks from words and skim time', () => {
    render(<WordCountPage />);
    paste('• Built Node.js tools.\n- Contact qa@example.org\n* Reduced latency 2.5%.');
    expect(stat('Words')).toBe('8');
    expect(stat('Sentences')).toBe('2');
    expect(stat('Skim time')).toBe('2s');
    expect(stat('Bullet rows')).toBe('3');
    expect(stat('Characters')).toBe('71');
    paste('## Résumé · 東京 | C++ C# 2026 – full-stack');
    expect(stat('Words')).toBe('6');
    expect(stat('Sentences')).toBe('0');
    paste('   ...\n• !!!\n---');
    expect(stat('Sentences')).toBe('0');
    expect(stat('Words')).toBe('0');
    paste('“Shipped!” Ready? Yes...\nNo trailing punctuation');
    expect(stat('Sentences')).toBe('3');
    paste('');
    expect(screen.queryByText('Words')).toBeNull();
  });

  it('does not cross either ATS length boundary because of a bullet', () => {
    render(<AtsCheckPage />);
    paste(`• ${'word '.repeat(199)}`);
    expect(screen.getByText(/Only 199 words/)).toBeTruthy();
    for (const count of [200, 1300]) {
      paste(`- ${'word '.repeat(count)}`);
      expect(screen.getByText(`${count} words.`)).toBeTruthy();
    }
    paste(`* ${'word '.repeat(1301)}`);
    expect(screen.getByText(/1301 words\./)).toBeTruthy();
  });
});
