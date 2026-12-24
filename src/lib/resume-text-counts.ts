// Keep technical terms (C++, Node.js), emails and percentages intact.
// Standalone formatting marks in pasted Markdown do not count as words.
const hasContent = /[\p{L}\p{N}]/u;

export function countResumeWords(text: string): number {
  return text.split(/\s+/).filter((token) => hasContent.test(token)).length;
}

export function countResumeSentences(text: string): number {
  let count = 0;
  for (const line of text.split(/\r?\n/)) {
    let start = 0;
    for (const end of line.matchAll(/[.!?]+[”’"')\]]*/g)) {
      const next = end.index + end[0].length;
      if (next < line.length && !/\s/.test(line[next])) continue;
      if (hasContent.test(line.slice(start, end.index))) count++;
      start = next;
    }
  }
  return count;
}
