import { calculateATSScore } from '@/lib/ats-score';

// Guest coverage counts whole terms. The workspace keeps the weighted substring score.
export type GuestCoverage = ReturnType<typeof guestCoverage>;

export function guestCoverage(resume: string, job: string) {
  const { matchedKeywords, missingKeywords, totalKeywords } = calculateATSScore(resume, job);
  const exact = new Set<string>();
  const lower = resume.toLowerCase();
  let previous = '';
  let end = -1;
  // Keep dotted names and C++ intact. Hyphens, slashes and sentence punctuation separate terms.
  for (const hit of lower.matchAll(/[\p{L}\p{N}\p{M}_+#]+(?:\.[\p{L}\p{N}\p{M}_+#]+)*/gu)) {
    const word = hit[0];
    exact.add(word);
    if (previous && lower.slice(end, hit.index) === ' ') exact.add(`${previous} ${word}`);
    previous = word;
    end = hit.index + word.length;
  }
  const full = matchedKeywords.filter((k) => exact.has(k));
  const partial = matchedKeywords.filter((k) => !exact.has(k));
  return { matchedKeywords: full, partial, missingKeywords, totalKeywords };
}
