import { replaceSpan } from "../core/edits.ts";
import { sentenceAt } from "../core/text-model.ts";
import type { Draft, Rule, TextModel } from "../core/types.ts";
import { phraseRule } from "./phrase.ts";

export const inflatedSignificance = phraseRule(
  {
    id: "inflated-significance",
    name: "Inflated significance",
    category: "significance",
    kind: "flag",
    signal: "strong",
    summary: "This phrase tells the reader something is important instead of showing why.",
    why: 'Chatbots often puff up their subject with stock phrases: a building "stands as a testament to" something, an event "marks a pivotal moment", a town has a "rich cultural heritage" and an "enduring legacy". The phrases claim importance without giving a fact that would show it, and they appear in the "undue emphasis on significance" list on Wikipedia\'s Signs of AI writing page. There is no safe automatic rewrite, so they are pointed out for you to replace with something specific or cut.',
    examples: [
      {
        input:
          "The bridge stands as a testament to the city's ambition and plays a pivotal role in trade.",
        flagged: ["stands as a testament to", "a pivotal role"],
      },
      {
        input: "Its rich cultural heritage and enduring legacy are deeply rooted in the region.",
        flagged: ["rich cultural heritage", "enduring legacy", "deeply rooted"],
      },
      {
        input: "The Old Testament was read aloud. The key opened a role-playing room.",
        flagged: [],
      },
    ],
  },
  [
    {
      re: /\b(?:(?:stands|serves) as |is |was |remains )?a (?:true |lasting |living )?testament to\b|\bstands as a testament\b/,
    },
    { re: /\b(?:a|an) (?:crucial|pivotal|vital|significant|key) (?:role|moment)\b/ },
    { re: /\bunderscor(?:es|ed|ing) (?:its|the|their) (?:importance|significance)\b/ },
    { re: /\breflect(?:s|ing)? broader\b/ },
    { re: /\b(?:setting|sets) the stage for\b/ },
    { re: /\bmark(?:s|ing) a (?:pivotal|significant) (?:moment|shift)\b/ },
    { re: /\brepresents a (?:[a-z]+ )?shift\b/ },
    { re: /\bkey turning point\b/ },
    { re: /\bevolving landscape\b/ },
    { re: /\bfocal point\b/ },
    { re: /\bindelible mark\b/ },
    { re: /\bdeeply rooted\b/ },
    { re: /\benduring legacy\b/ },
    { re: /\brich (?:cultural )?heritage\b/ },
    { re: /\brich tapestry\b/ },
  ],
);

const ING_CLAUSE =
  /, (?:highlighting|underscoring|emphasizing|reflecting|symbolizing|showcasing|ensuring|fostering|contributing to|cultivating|encompassing)\b/gi;
/**
 * Signs the clause stops before the sentence does: more punctuation or a joined main clause, as
 * in "The bridge, reflecting light, glowed." Cutting to the sentence end would take that too.
 */
const CLAUSE_BREAK = /[,;:\u2013\u2014]|\s(?:and|but|so|yet|then|because|which|who)\s/i;
const CLOSERS = "\"'”’)]";
const TERMINATORS = ".!?";

/** Whether quotes and brackets in `s` pair up, so cutting it leaves none dangling. */
function balanced(s: string): boolean {
  const count = (ch: string) => s.split(ch).length - 1;
  return (
    count('"') % 2 === 0 &&
    count("“") === count("”") &&
    count("(") === count(")") &&
    count("[") === count("]")
  );
}

const ING_SUMMARY =
  'This trailing "-ing" clause comments on the sentence instead of adding a fact.';

export const superficialIng: Rule = {
  id: "superficial-ing",
  name: 'Trailing "-ing" clause',
  category: "significance",
  kind: "suggestion",
  signal: "strong",
  summary: ING_SUMMARY,
  why: 'Chatbots like to end a sentence with a comma and an "-ing" phrase that comments on what was just said: "The bridge opened in 1932, highlighting the city\'s growth." The added clause usually claims a meaning or importance the sentence has not earned, and it is listed on Wikipedia\'s Signs of AI writing page as superficial analysis. Cutting the clause is offered only when it runs to the end of the sentence with no further comma, dash or joining word such as "and", "but", "so" or "because", so the main clause is never cut with it; if it carries a real fact, rewrite it as its own sentence instead.',
  examples: [
    {
      input: "The bridge opened in 1932, highlighting the city's rapid growth.",
      output: "The bridge opened in 1932.",
    },
    {
      input: 'He said "it opened in 1932, reflecting demand." Then he left.',
      output: 'He said "it opened in 1932." Then he left.',
    },
    {
      input: "It opened in 1932, highlighting growth, and closed in 1990, reflecting decline.",
      output: "It opened in 1932, highlighting growth, and closed in 1990.",
    },
    {
      input: "Highlighting the risks, the report urged caution. Prices rose, as expected.",
      flagged: [],
    },
    {
      input: "The bridge, reflecting light, glowed at night.",
      flagged: [],
    },
  ],
  detect: (model: TextModel): Draft[] => {
    const { text } = model;
    const drafts: Draft[] = [];
    for (const m of text.matchAll(ING_CLAUSE)) {
      const s = sentenceAt(model, m.index);
      if (!s) continue;
      // The clause runs to the sentence end, before its final punctuation and closing marks.
      let end = s.end;
      while (end > m.index && CLOSERS.includes(text[end - 1] as string)) end--;
      while (end > m.index && TERMINATORS.includes(text[end - 1] as string)) end--;
      const keywordEnd = m.index + m[0].length;
      if (end <= keywordEnd || CLAUSE_BREAK.test(text.slice(keywordEnd, end))) continue;
      const span = { start: m.index, end };
      if (!balanced(text.slice(span.start, span.end))) continue;
      drafts.push({
        span,
        message: ING_SUMMARY,
        options: [{ label: "cut the clause", edit: replaceSpan(span, "") }],
      });
    }
    return drafts;
  },
};

export const challengesOutlook = phraseRule(
  {
    id: "challenges-outlook",
    name: "Challenges and outlook section",
    category: "structure",
    kind: "flag",
    signal: "strong",
    summary:
      "This is a stock section about challenges and the future that chatbots add to many topics.",
    why: 'Chatbot-written articles often end with the same outline: a section headed "Challenges and Legacy" or "Future Outlook", sentences such as "Despite these challenges, the town continues to thrive", and a vague look ahead. The section follows a template rather than the subject, and Wikipedia\'s Signs of AI writing page lists it. Whether to keep, rewrite or cut it depends on the facts, so it is only pointed out.',
    examples: [
      {
        input: "## Future Outlook\n\nDespite these challenges, the bridge remains popular.",
        flagged: ["Future Outlook", "Despite these challenges"],
      },
      {
        input: "The town faces several challenges, including floods.",
        flagged: ["faces several challenges"],
      },
      {
        input: "## Outlook for 2027\n\nThe challenges were many. Our future outlook is bright.",
        flagged: [],
      },
    ],
  },
  [
    { re: /\bDespite (?:these|its|the|their) challenges\b/ },
    { re: /\bfaces several challenges\b/ },
    {
      re: /(?<=^[ \t]*#{1,6}[ \t]+)(?:(?:Challenges and )?Future Outlook|Challenges and Legacy)(?=[ \t#]*\r?$)/m,
      message: "This is a stock heading that chatbots add to articles on many topics.",
    },
  ],
);
