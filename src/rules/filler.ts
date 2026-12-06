import { sentenceAt } from "../core/text-model.ts";
import type { Draft, Rule, TextModel } from "../core/types.ts";
import { phraseRule } from "./phrase.ts";

export const importantToNote = phraseRule(
  {
    id: "important-to-note",
    name: '"It\'s important to note"',
    category: "filler",
    kind: "suggestion",
    signal: "strong",
    summary: '"It\'s important to note that" adds words without adding meaning.',
    why: 'Chatbots announce that something matters before saying it: "It is important to note that", "It is worth mentioning that". The sentence says the same thing without the opener, and the habit of flagging every other point as important is one of the patterns listed on Wikipedia\'s Signs of AI writing page. Removing the opener keeps the rest of the sentence.',
    examples: [
      {
        input: "It is important to note that the bridge is closed on Sundays.",
        output: "The bridge is closed on Sundays.",
      },
      {
        input: "The bridge opened in 1932. It's worth noting that it is red.",
        output: "The bridge opened in 1932. It is red.",
      },
      {
        input: "It is important to note that, in 1990, it rained.",
        output: "In 1990, it rained.",
      },
      {
        input: "Safety is important to note-takers. We think it is worth noting that down.",
        flagged: [],
      },
    ],
  },
  [
    {
      re: /\bIt(?:['’]s| is) (?:important|worth|crucial) (?:to note|noting|mentioning|to mention) that\b,?/,
      remove: true,
      capitalizeNext: true,
      sentenceStart: true,
    },
  ],
);

export const sectionSummary = phraseRule(
  {
    id: "section-summary",
    name: "Summary opener",
    category: "filler",
    kind: "suggestion",
    signal: "weak",
    summary:
      'Opening a paragraph with "In conclusion," or "Overall," announces a summary instead of giving one.',
    why: 'Chatbots tend to close a piece with a paragraph that starts "In conclusion," or "Overall," and then repeats what was already said. Many human writers use these openers too, especially in school essays, so it only counts when other patterns are present. Wikipedia\'s Signs of AI writing page lists them. Removing the opener is offered; whether the summary paragraph is needed at all is up to you.',
    examples: [
      {
        input: "The bridge is old.\n\nIn conclusion, the bridge needs repair.",
        output: "The bridge is old.\n\nThe bridge needs repair.",
      },
      {
        input: "Overall, the results were good.",
        output: "The results were good.",
      },
      {
        input: "The team did well overall, and in summary, nobody complained.",
        flagged: [],
      },
    ],
  },
  [
    {
      re: /\b(?:In conclusion|In summary|To sum up|Overall),/,
      remove: true,
      capitalizeNext: true,
      paragraphStart: true,
    },
  ],
);

export const additionallyOpener = phraseRule(
  {
    id: "additionally-opener",
    name: '"Additionally," opener',
    category: "filler",
    kind: "suggestion",
    signal: "weak",
    summary: 'Starting a sentence with "Additionally," is stiff where "Also," or nothing would do.',
    why: 'Chatbots link sentences with formal transition words, and "Additionally," at the start of a sentence is one of the most common. It is not wrong, and many human writers use it, so it only counts when other patterns are present. Wikipedia\'s Signs of AI writing page lists it among the overused words. You can drop it or swap in "Also,".',
    examples: [
      {
        input: "The bridge is red. Additionally, it is long.",
        output: "The bridge is red. It is long.",
      },
      {
        input: "The bridge is red and, additionally, long.",
        flagged: [],
      },
    ],
  },
  [
    {
      re: /\bAdditionally,/,
      remove: true,
      capitalizeNext: true,
      sentenceStart: true,
      options: [{ label: "Also,", replacement: "also," }],
    },
  ],
);

export const negativeParallelism = phraseRule(
  {
    id: "negative-parallelism",
    name: "Negative parallelism",
    category: "structure",
    kind: "flag",
    signal: "strong",
    summary: 'The "not just this, but that" construction makes a point sound bigger than it is.',
    why: 'Chatbots like to set up a contrast that nobody asked for: "It\'s not just a bridge, it\'s a symbol.", "not only fast but also reliable", "No fuss, no waiting, just results." Used once it can work; used often it sounds like advertising copy. Wikipedia\'s Signs of AI writing page lists these constructions. Rewriting them needs a person, so they are only pointed out.',
    examples: [
      {
        input: "It's not just a bridge, it's a symbol of the city.",
        flagged: ["It's not just a bridge, it's"],
      },
      {
        input: "The bridge is not only long but also beautiful.",
        flagged: ["not only long but also"],
      },
      {
        input: "No tolls, no queues, just a quiet crossing.",
        flagged: ["No tolls, no queues, just"],
      },
      {
        input: "It is not finished. The bridge is not only a road; it carries trains.",
        flagged: [],
      },
    ],
  },
  [
    { re: /\bnot only\b[^.!?;\n]{1,150}?\bbut(?: also)?\b/ },
    {
      re: /\b(?:it|this|that)(?:['’]s| is) not (?:just |only |merely )?[^.!?\n,;]{1,80}, (?:it|this|that)(?:['’]s| is)\b/,
    },
    {
      re: /\b(?:(?:it|this|that) )?isn['’]t (?:just|only|merely)\b[^.!?\n,;]{1,80}, it['’]s\b/,
    },
    { re: /\bno \w+, no \w+, just\b/ },
  ],
);

const RATHER_THAN = /\brather than\b/gi;
const SHOULD_BE_AS = /\bshould be (?:treated|seen|read|presented) as\b/i;

const RATHER_SUMMARY =
  "The sentence tells the reader how something should be seen instead of describing it.";

export const ratherThan: Rule = {
  id: "rather-than",
  name: '"Rather than" framing',
  category: "structure",
  kind: "flag",
  signal: "weak",
  summary: RATHER_SUMMARY,
  why: 'Chatbots often frame a topic by telling the reader how to regard it: "it should be seen as a turning point rather than a setback". The sentence argues for an interpretation instead of giving facts the reader can judge. "Rather than" is common in ordinary writing, so it is only flagged when the same sentence also says something "should be seen as" or "treated as". Wikipedia\'s Signs of AI writing page describes this kind of editorialising.',
  examples: [
    {
      input: "The closure should be seen as a pause rather than an ending.",
      flagged: ["rather than"],
    },
    {
      input: "We walked rather than drove. The bridge should be seen as a landmark.",
      flagged: [],
    },
  ],
  detect: (model: TextModel): Draft[] => {
    const drafts: Draft[] = [];
    for (const m of model.text.matchAll(RATHER_THAN)) {
      const s = sentenceAt(model, m.index);
      if (!s || !SHOULD_BE_AS.test(model.text.slice(s.start, s.end))) continue;
      drafts.push({
        span: { start: m.index, end: m.index + m[0].length },
        message: RATHER_SUMMARY,
      });
    }
    return drafts;
  },
};
