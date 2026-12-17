export interface ATSResult {
  score: number;
  matchedKeywords: string[];
  missingKeywords: string[];
  totalKeywords: number;
}

const STOP_WORDS = new Set([
  'the',
  'a',
  'an',
  'is',
  'are',
  'was',
  'were',
  'be',
  'been',
  'being',
  'have',
  'has',
  'had',
  'do',
  'does',
  'did',
  'will',
  'shall',
  'should',
  'would',
  'could',
  'may',
  'might',
  'can',
  'need',
  'must',
  'ought',
  'and',
  'or',
  'but',
  'nor',
  'not',
  'so',
  'yet',
  'both',
  'either',
  'neither',
  'each',
  'every',
  'all',
  'any',
  'few',
  'more',
  'most',
  'other',
  'some',
  'such',
  'than',
  'too',
  'very',
  'just',
  'also',
  'for',
  'from',
  'with',
  'about',
  'into',
  'through',
  'during',
  'before',
  'after',
  'above',
  'below',
  'between',
  'under',
  'over',
  'out',
  'off',
  'up',
  'down',
  'in',
  'on',
  'at',
  'to',
  'of',
  'by',
  'as',
  'if',
  'that',
  'this',
  'these',
  'those',
  'what',
  'which',
  'who',
  'whom',
  'how',
  'when',
  'where',
  'why',
  'its',
  'it',
  'we',
  'they',
  'you',
  'he',
  'she',
  'our',
  'your',
  'their',
  'his',
  'her',
  'my',
]);

const FILLER_WORDS = new Set([
  'experience',
  'team',
  'work',
  'company',
  'role',
  'position',
  'job',
  'ability',
  'skills',
  'requirements',
  'qualifications',
  'responsibilities',
  'opportunity',
  'looking',
  'seeking',
  'join',
  'ideal',
  'candidate',
  'required',
  'preferred',
  'plus',
  'strong',
  'excellent',
  'good',
  'working',
  'environment',
  'culture',
  'benefits',
  'salary',
  'apply',
  'include',
  'including',
  'etc',
  'well',
  'like',
  'new',
  'use',
  'using',
  'ensure',
  'help',
  'across',
  'within',
  'part',
  'best',
  'years',
]);

function tokenize(text: string): string[] {
  return text
    .toLowerCase()
    .replace(/[^a-z0-9+#.\s-]/g, ' ')
    .split(/\s+/)
    .map((w) => w.replace(/^[.-]+|[.-]+$/g, '')) // strip leading/trailing dots and dashes
    .filter((w) => w.length >= 3);
}

function isKeyword(word: string): boolean {
  return !STOP_WORDS.has(word) && !FILLER_WORDS.has(word);
}

function extractBigrams(words: string[]): string[] {
  const bigrams: string[] = [];
  for (let i = 0; i < words.length - 1; i++) {
    if (isKeyword(words[i]) && isKeyword(words[i + 1])) {
      bigrams.push(`${words[i]} ${words[i + 1]}`);
    }
  }
  return bigrams;
}

interface KeywordNode {
  next: Map<string, number>;
  failure: number;
  outputs: string[];
}

function addKeywordNodes(nodes: KeywordNode[], keywords: Iterable<string>): void {
  for (const keyword of keywords) {
    let state = 0;
    for (const character of keyword) {
      let next = nodes[state].next.get(character);
      if (next === undefined) {
        next = nodes.length;
        nodes[state].next.set(character, next);
        nodes.push({ next: new Map(), failure: 0, outputs: [] });
      }
      state = next;
    }
    nodes[state].outputs.push(keyword);
  }
}

function addKeywordFailureLinks(nodes: KeywordNode[]): void {
  const queue = [...nodes[0].next.values()];
  for (let offset = 0; offset < queue.length; offset += 1) {
    const state = queue[offset];
    for (const [character, next] of nodes[state].next) {
      queue.push(next);
      let failure = nodes[state].failure;
      while (failure !== 0 && !nodes[failure].next.has(character)) {
        failure = nodes[failure].failure;
      }
      nodes[next].failure = nodes[failure].next.get(character) ?? 0;
      nodes[next].outputs.push(...nodes[nodes[next].failure].outputs);
    }
  }
}

function buildKeywordNodes(keywords: Iterable<string>): KeywordNode[] {
  const nodes: KeywordNode[] = [{ next: new Map(), failure: 0, outputs: [] }];
  addKeywordNodes(nodes, keywords);
  addKeywordFailureLinks(nodes);
  return nodes;
}

function findContainedKeywords(text: string, keywords: Iterable<string>): Set<string> {
  const nodes = buildKeywordNodes(keywords);
  const matches = new Set<string>();
  let state = 0;
  for (const character of text) {
    while (state !== 0 && !nodes[state].next.has(character)) {
      state = nodes[state].failure;
    }
    state = nodes[state].next.get(character) ?? 0;
    for (const keyword of nodes[state].outputs) matches.add(keyword);
  }
  return matches;
}

export function calculateATSScore(resumeText: string, jdText: string): ATSResult {
  if (!resumeText.trim() || !jdText.trim()) {
    return { score: 0, matchedKeywords: [], missingKeywords: [], totalKeywords: 0 };
  }

  // Split before tokenization removes list separators. Phrases stay within an item,
  // while repeated terms still count across the entire job description.
  const items = jdText.split(/[,;|•·▪●\r\n\t]+/).map(tokenize);
  const resumeLower = resumeText.toLowerCase();

  // Count keyword frequency in JD
  const freq = new Map<string, number>();
  for (const word of items.flat()) {
    if (isKeyword(word)) {
      freq.set(word, (freq.get(word) ?? 0) + 1);
    }
  }

  // Extract bigrams from JD
  const jdBigrams = items.flatMap(extractBigrams);
  const bigramFreq = new Map<string, number>();
  for (const bg of jdBigrams) {
    bigramFreq.set(bg, (bigramFreq.get(bg) ?? 0) + 1);
  }

  // Important = appears 2+ times (unigrams or bigrams)
  const important = new Set<string>();
  const regular = new Set<string>();

  for (const [word, count] of freq) {
    if (count >= 2) important.add(word);
    else regular.add(word);
  }
  for (const [bg, count] of bigramFreq) {
    if (count >= 2) important.add(bg);
    else regular.add(bg);
  }

  // If no important keywords, promote all regular to important
  if (important.size === 0) {
    for (const w of regular) important.add(w);
    regular.clear();
  }

  const totalKeywords = important.size + regular.size;
  if (totalKeywords === 0) {
    return { score: 0, matchedKeywords: [], missingKeywords: [], totalKeywords: 0 };
  }

  const matchedImportant: string[] = [];
  const matchedRegular: string[] = [];
  const missingKeywords: string[] = [];
  const containedKeywords = findContainedKeywords(resumeLower, [...important, ...regular]);
  for (const keyword of important) {
    if (containedKeywords.has(keyword)) matchedImportant.push(keyword);
    else missingKeywords.push(keyword);
  }
  for (const keyword of regular) {
    if (containedKeywords.has(keyword)) matchedRegular.push(keyword);
    else missingKeywords.push(keyword);
  }

  const matchedKeywords = [...matchedImportant, ...matchedRegular];

  // Score: important keywords worth 70%, regular worth 30%
  let score: number;
  if (regular.size === 0) {
    // All keywords are "important" (promoted) -- simple ratio
    score = (matchedImportant.length / important.size) * 100;
  } else {
    const importantScore = important.size > 0 ? (matchedImportant.length / important.size) * 70 : 0;
    const regularScore = regular.size > 0 ? (matchedRegular.length / regular.size) * 30 : 0;
    score = importantScore + regularScore;
  }

  return {
    score: Math.round(score),
    matchedKeywords,
    missingKeywords,
    totalKeywords,
  };
}
