import type { PhraseOption } from "./phrase.ts";
import { phraseRule } from "./phrase.ts";

const SPACED: PhraseOption[] = [
  { label: "comma", replacement: ", " },
  { label: "period", replacement: ". ", capitalizeNext: true },
  { label: "colon", replacement: ": " },
];

export const emDash = phraseRule(
  {
    id: "em-dash",
    name: "Em dash",
    category: "punctuation",
    kind: "suggestion",
    signal: "weak",
    summary:
      "Chatbots use the em dash far more than most writers, where a comma, period or colon would do.",
    why: "Chatbot prose leans on the long dash to join clauses, often several times in one paragraph. Many careful writers use it too, so a single dash means little; it is only worth checking when they pile up. Wikipedia's Signs of AI writing page lists heavy em dash use. A comma, a period or a colon is offered in its place. Dashes at the start of a line, as in dialogue or an attribution, and dashes between numbers are left alone.",
    examples: [
      {
        input: "The bridge is old \u2014 it opened in 1932.",
        output: "The bridge is old, it opened in 1932.",
      },
      {
        input: "The bridge\u2014now closed\u2014was red.",
        output: "The bridge, now closed, was red.",
      },
      {
        input:
          "\u2014 Who is there?\n> Be brief.\n> \u2014 Anonymous\n\nOpen 1990\u20142000 and 9 \u2014 5.",
        flagged: [],
      },
    ],
  },
  [
    {
      re: /(?<=[\p{L})\]]) \u2014 (?=[\p{L}\p{N}"'“‘(])|(?<=\p{N}) \u2014 (?=[\p{L}"'“‘(])/u,
      options: SPACED,
    },
    { re: /(?<=\p{L})\u2014(?=\p{L})/u, options: SPACED },
  ],
);
