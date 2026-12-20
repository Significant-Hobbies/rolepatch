import { expect, it } from 'vitest';

import { guestCoverage } from '@/app/tools/guest-coverage';

it.each([
  ['JavaScript, then Java', 'Java', ['java'], []],
  ['C++ / Node.js.', 'C++, Node.js', ['c++', 'node.js'], []],
  ['AWS-based', 'AWS', ['aws'], []],
  ['NoSQL and SQL.', 'SQL', ['sql'], []],
  ['Maintained forestry maps.', 'REST', [], ['rest']],
  ['préJava文字', 'Java', [], ['java']],
  ['machine learnings', 'machine learning', ['machine'], ['learning', 'machine learning']],
  ['Machine learning', 'machine learning', ['machine', 'learning', 'machine learning'], []],
  ['JavaScript and NoSQL', 'Java and SQL and Python', [], ['java', 'sql']],
] as const)('checks whole terms in %s', (text, job, full, partial) => {
  const result = guestCoverage(text, job);
  expect(result.matchedKeywords).toEqual(full);
  expect(result.partial).toEqual(partial);
  expect(full.length + partial.length + result.missingKeywords.length).toBe(result.totalKeywords);
});
