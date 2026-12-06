import { indexAt, overlapsAny, overlapsProtected } from "../core/text-model.ts";
import type { Draft, Rule, Span, TextModel } from "../core/types.ts";
import { aiVocabulary, aiVocabularyWord } from "./vocabulary.ts";

/** Quotes each word and joins them as "a", "b" and "c". */
function listWords(words: readonly string[]): string {
  const quoted = words.map((w) => `"${w}"`);
  if (quoted.length < 2) return quoted.join("");
  return `${quoted.slice(0, -1).join(", ")} and ${quoted[quoted.length - 1]}`;
}

// Rule of three

const WORD = "[\\p{L}\\p{N}][\\p{L}\\p{N}'’-]*";
/** The middle of a list of three: ", B and " or ", B, and ", where B is one to four words. */
const MIDDLE = new RegExp(`, (${WORD}(?: ${WORD}){0,3}),? and (?=[\\p{L}\\p{N}])`, "gu");
const WORD_CHAR = /[\p{L}\p{N}'’-]/u;
const ALNUM = /[\p{L}\p{N}]/u;
const ARTICLE = /^(?:a|an|the)$/i;
const CONJUNCTION = /^(?:and|or)$/i;
const MAX_ITEM_WORDS = 4;
/** An opening word or clause start, which makes the "first item" an introduction instead. */
const INTRODUCTORY =
  /^(?:if|when|after|although|since|while|on|for|by|in|last|however|thanks|yes|no|also|then|so|but|still|instead|meanwhile|moreover|furthermore|therefore|thus|hence)$/i;
const SUBJECT_PRONOUN = /^(?:i|we|it|they|he|she|you)$/i;
/** What may follow the last item: closing punctuation, or the end of the sentence. */
const AFTER_LAST = /^\s*(?:[.,;:!?)\]"'”’]|$)/;
/** Set phrases that happen to be lists of three. */
const IDIOMS =
  /\b(?:red, white,? and blue|the good, the bad,? and the ugly|lock, stock,? and barrel|hook, line,? and sinker|signed, sealed,? and delivered|reduce, reuse,? and recycle|tall, dark,? and handsome|faith, hope,? and (?:love|charity)|men, women,? and children)\b/gi;

interface Word extends Span {
  text: string;
}

function isWordChar(ch: string | undefined): boolean {
  return ch !== undefined && WORD_CHAR.test(ch);
}

/**
 * Up to `max` words running back from `end`, no further than `lo`, joined by single spaces and
 * nearest first. Stops before "and" or "or", which start a different list item.
 */
function wordsBefore(text: string, lo: number, end: number, max: number): Word[] {
  const words: Word[] = [];
  let pos = end;
  while (words.length < max) {
    let runStart = pos;
    while (runStart > lo && isWordChar(text[runStart - 1])) runStart--;
    let start = runStart;
    while (start < pos && !ALNUM.test(text[start] as string)) start++;
    const word = text.slice(start, pos);
    if (word === "" || CONJUNCTION.test(word)) break;
    words.push({ start, end: pos, text: word });
    const joined = runStart - 1 > lo && text[runStart - 1] === " ";
    if (start !== runStart || !joined || !isWordChar(text[runStart - 2])) break;
    pos = runStart - 1;
  }
  return words;
}

/** Up to `max` words running on from `start`, no further than `hi`, joined by single spaces. */
function wordsAfter(text: string, start: number, hi: number, max: number): Word[] {
  const words: Word[] = [];
  let pos = start;
  while (words.length < max && pos < hi && ALNUM.test(text[pos] as string)) {
    let end = pos;
    while (end < hi && isWordChar(text[end])) end++;
    const word = text.slice(pos, end);
    if (CONJUNCTION.test(word)) break;
    words.push({ start: pos, end, text: word });
    if (text[end] !== " ") break;
    pos = end + 1;
  }
  return words;
}

/** Whether the last character before `end` that is not a space, back to `lo`, is a comma. */
function commaBefore(text: string, lo: number, end: number): boolean {
  let i = end;
  while (i > lo && /\s/.test(text[i - 1] as string)) i--;
  return i > lo && text[i - 1] === ",";
}

/** Lists of exactly three short items, each inside one sentence. */
function triples(model: TextModel): Span[] {
  const { text } = model;
  // matchAll yields sorted, non-overlapping matches, as overlapsAny needs.
  const idioms = [...text.matchAll(IDIOMS)].map((m) => ({
    start: m.index,
    end: m.index + m[0].length,
  }));
  const found: Span[] = [];
  for (const s of model.sentences) {
    const sentence = text.slice(s.start, s.end);
    for (const m of sentence.matchAll(MIDDLE)) {
      const middle = (m[1] as string).split(" ");
      if (middle.some((w) => CONJUNCTION.test(w))) continue;
      // The first and last items get as many words as the middle one, plus a leading article.
      const size = middle.length;
      const comma = s.start + m.index;
      const before = wordsBefore(text, s.start, comma, MAX_ITEM_WORDS + 1);
      if (before.length === 0) continue;
      let first = before.slice(0, size);
      const article = before[first.length];
      if (article && first.length < MAX_ITEM_WORDS && ARTICLE.test(article.text)) {
        first = before.slice(0, first.length + 1);
      }
      const firstWord = first[first.length - 1] as Word;
      const start = firstWord.start;
      if (INTRODUCTORY.test(firstWord.text)) continue;
      if (start === s.start && first.length === 1 && /^\p{L}+ly$/iu.test(firstWord.text)) continue;
      if (SUBJECT_PRONOUN.test(middle[0] as string)) continue;
      // A comma before the first item means the list has more than three.
      if (first.length === before.length && commaBefore(text, s.start, start)) continue;

      // The last item starts as long as the middle one and may run longer, as in "trust,
      // clarity, and consistent feedback", up to the first length the sentence can end after.
      const after = wordsAfter(text, comma + m[0].length, s.end, MAX_ITEM_WORDS);
      let last: Word | undefined;
      for (let n = Math.max(1, Math.min(size, after.length)); n <= after.length; n++) {
        const word = after[n - 1] as Word;
        if (ARTICLE.test(word.text)) continue;
        if (AFTER_LAST.test(text.slice(word.end, s.end))) {
          last = word;
          break;
        }
      }
      if (!last) continue;

      const span = { start, end: last.end };
      if (overlapsProtected(model, span) || overlapsAny(idioms, span)) continue;
      found.push(span);
    }
  }
  return found;
}

export const ruleOfThree: Rule = {
  id: "rule-of-three",
  name: "Rule of three",
  category: "structure",
  kind: "flag",
  signal: "weak",
  summary:
    "Lists of exactly three short items keep coming back, which makes the rhythm predictable.",
  why: 'Chatbots group things in threes far more often than most writers do: "fast, simple and reliable", "its history, culture and cuisine". One list of three is ordinary writing, so lists are only pointed out when the text has two or more of them, each with items of one to four words inside a single sentence. Wikipedia\'s Signs of AI writing page lists this overuse of the rule of three. Whether to drop an item, add one or rewrite the sentence depends on what the list says, so there is no automatic change. Fixed phrases such as "red, white and blue" are not counted.',
  examples: [
    {
      input:
        "The town has a harbour, a castle and a church. Visitors praise its food, people, and history.",
      flagged: ["a harbour, a castle and a church", "food, people, and history"],
    },
    {
      input: "It is fast, cheap and reliable.\n\nThe kit holds a hammer, two saws and a drill.",
      flagged: ["fast, cheap and reliable", "a hammer, two saws and a drill"],
    },
    {
      input:
        "The town has a harbour, a castle and a church. The flag is red, white and blue. We bought salt, pepper, oil and vinegar.",
      flagged: [],
    },
  ],
  detect: (model: TextModel): Draft[] => {
    const found = triples(model);
    if (found.length < 2) return [];
    const message = `The text has ${found.length} lists of exactly three short items, which makes the rhythm predictable.`;
    return found.map((span) => ({ span, message }));
  },
};

// Vocabulary cluster

/** Words from the AI vocabulary list on Wikipedia's page that ai-vocabulary does not replace. */
const CLUSTER_WORDS: readonly { word: string; re: RegExp }[] = [
  { word: "additionally", re: /\badditionally\b/gi },
  { word: "align with", re: /\balign(?:s|ed|ing)? with\b/gi },
  { word: "boasts", re: /\bboasts\b/gi },
  { word: "crucial", re: /\bcrucial\b/gi },
  { word: "deep dive", re: /\bdeep[- ]dives?\b/gi },
  { word: "emphasizing", re: /\bemphasi[sz]ing\b/gi },
  { word: "enduring", re: /\benduring\b/gi },
  { word: "enhance", re: /\benhanc(?:e|es|ed|ing)\b/gi },
  { word: "fostering", re: /\bfostering\b/gi },
  { word: "highlight", re: /\bhighlight(?:s|ed|ing)\b/gi },
  { word: "interplay", re: /\binterplay\b/gi },
  { word: "intricate", re: /\bintricate\b/gi },
  { word: "intricacies", re: /\bintricacies\b/gi },
  { word: "landscape", re: /\blandscape\b/gi },
  { word: "robust", re: /\brobust\b/gi },
  { word: "testament", re: /\btestament\b/gi },
  {
    word: "underscore",
    re: /\bunderscor(?:ed|ing)\b|\bunderscores(?= (?:the|a|an|its|their|this|that|these|those|how|why)\b)/gi,
  },
  { word: "valuable", re: /\bvaluable\b/gi },
  { word: "vibrant", re: /\bvibrant\b/gi },
];
const CLUSTER_SIZE = 3;
const WINDOW = 3;

interface Hit extends Span {
  word: string;
  /** False for an ai-vocabulary word, which counts toward the cluster but is never reported here. */
  report: boolean;
}

function findHits(model: TextModel): Hit[] {
  const { text } = model;
  const hits: Hit[] = [];
  for (const { word, re } of CLUSTER_WORDS) {
    for (const m of text.matchAll(re)) {
      hits.push({ start: m.index, end: m.index + m[0].length, word, report: true });
    }
  }
  // ai-vocabulary reports its own words; count exactly the occurrences it reports.
  for (const d of aiVocabulary.detect(model)) {
    const excerpt = text.slice(d.span.start, d.span.end);
    const word = aiVocabularyWord(excerpt) ?? excerpt.toLowerCase();
    hits.push({ ...d.span, word, report: false });
  }
  return hits.filter((h) => !overlapsProtected(model, h)).sort((a, b) => a.start - b.start);
}

export const vocabularyCluster: Rule = {
  id: "vocabulary-cluster",
  name: "AI vocabulary cluster",
  category: "vocabulary",
  kind: "flag",
  signal: "strong",
  summary: "Several words that chatbots overuse appear close together here.",
  why: 'Wikipedia\'s Signs of AI writing page keeps a list of words that chatbots use far more often than people do, such as "crucial", "robust", "vibrant", "intricate", "landscape" and "underscore". Most of them have ordinary literal meanings, and the page warns that one of them on its own means little. What stands out is several different ones close together. A word is pointed out when three or more different words from the list fall within three consecutive sentences. Words from the AI vocabulary rule, such as "delve" and "pivotal", count toward the three but are not reported again here. Replacing the words one for one rarely helps; rewriting the passage in plainer terms usually does.',
  examples: [
    {
      input: "The city has a vibrant arts scene. Its robust economy is crucial to the region.",
      flagged: ["vibrant", "robust", "crucial"],
    },
    {
      input: "The report highlights the intricate interplay of trade and enduring local customs.",
      flagged: ["highlights", "intricate", "interplay", "enduring"],
    },
    {
      input: "We delve into a robust and crucial topic.",
      flagged: ["robust", "crucial"],
    },
    {
      input:
        "The plan is robust. We walked to the river and had lunch. Later we swam. The city is vibrant.",
      flagged: [],
    },
  ],
  detect: (model: TextModel): Draft[] => {
    const { sentences } = model;
    const bySentence: Hit[][] = sentences.map(() => []);
    for (const h of findHits(model)) bySentence[indexAt(sentences, h.start)]?.push(h);

    // For each reported hit in a window with enough distinct words, the other words seen there.
    const nearby = new Map<Hit, Set<string>>();
    const size = Math.min(WINDOW, sentences.length);
    for (let i = 0; i + size <= sentences.length; i++) {
      const inWindow = bySentence.slice(i, i + size).flat();
      const words = new Set(inWindow.map((h) => h.word));
      if (words.size < CLUSTER_SIZE) continue;
      for (const h of inWindow) {
        if (!h.report) continue;
        const others = nearby.get(h) ?? new Set<string>();
        for (const w of words) if (w !== h.word) others.add(w);
        nearby.set(h, others);
      }
    }

    return [...nearby]
      .sort(([a], [b]) => a.start - b.start)
      .map(([h, others]) => ({
        span: { start: h.start, end: h.end },
        message: `"${h.word}" appears close to ${listWords([...others])}, all words that chatbots overuse.`,
      }));
  },
};
