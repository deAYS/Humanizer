import { replaceSpan } from "../core/edits.ts";
import { overlapsProtected, sentenceAt } from "../core/text-model.ts";
import type { Draft, Edit, Option, Rule, Span, TextModel } from "../core/types.ts";

/**
 * A spaced dash between words, or an unspaced one between letters. Dashes at the start of a
 * line, as in dialogue or an attribution, and dashes between numbers do not match.
 */
const DASH =
  /(?<=[\p{L})\]]) \u2014 (?=[\p{L}\p{N}"'“‘(])|(?<=\p{N}) \u2014 (?=[\p{L}"'“‘(])|(?<=\p{L})\u2014(?=\p{L})/gu;
/** Words after which a comma joins the clauses: "It is old, but sound." */
const CONJUNCTION = /^(?:and|but|or|nor|so|yet)$/i;
/** Words that start a clause of their own: "It is old. It opened in 1932." */
const SUBJECT = /^(?:i|we|you|he|she|it|they|this|that|these|those|there)$/i;
/** Up to this many words before the sentence end read as a short phrase: "One flaw: rust." */
const SHORT_PHRASE_WORDS = 4;
const TRAILING = /[\s.!?"'”’)\]]+$/u;

type Choice = "comma" | "period" | "colon";

const OPTIONS: Record<Choice, { label: string; replacement: string; capitalizeNext?: boolean }> = {
  comma: { label: "comma", replacement: ", " },
  period: { label: "period", replacement: ". ", capitalizeNext: true },
  colon: { label: "colon", replacement: ": " },
};

const MESSAGES = {
  pair: "This pair of dashes sets off a phrase that commas or parentheses would set off as well.",
  joined: "This dash comes before a joining word, where a comma would do.",
  clause: "This dash joins two clauses that could stand as two sentences.",
  phrase: "This dash introduces a short phrase, where a colon would do.",
};

function options(span: Span, order: Choice[]): Option[] {
  return order.map((c) => {
    const o = OPTIONS[c];
    const edit: Edit = replaceSpan(span, o.replacement);
    if (o.capitalizeNext) edit.capitalizeNext = true;
    return { label: o.label, edit };
  });
}

/** The words from `from` up to `to`, without the closing punctuation of the sentence. */
function wordsBetween(text: string, from: number, to: number): string[] {
  return text.slice(from, to).replace(TRAILING, "").split(/\s+/).filter(Boolean);
}

/** A single dash: the options that keep the sentence readable come first. */
function single(text: string, dash: Span, until: number): Draft {
  const words = wordsBetween(text, dash.end, until);
  const next = (words[0] ?? "").replace(/^["'“‘(]+/u, "");
  if (CONJUNCTION.test(next)) {
    return {
      span: dash,
      message: MESSAGES.joined,
      options: options(dash, ["comma", "period", "colon"]),
    };
  }
  if (!SUBJECT.test(next) && words.length <= SHORT_PHRASE_WORDS) {
    return {
      span: dash,
      message: MESSAGES.phrase,
      options: options(dash, ["colon", "comma", "period"]),
    };
  }
  return {
    span: dash,
    message: MESSAGES.clause,
    options: options(dash, ["period", "colon", "comma"]),
  };
}

function detectDashes(model: TextModel): Draft[] {
  const { text } = model;
  const drafts: Draft[] = [];
  // Dashes grouped by sentence, so a pair around a phrase is seen as one.
  const groups = new Map<number, Span[]>();
  for (const m of text.matchAll(DASH)) {
    const span = { start: m.index, end: m.index + m[0].length };
    if (overlapsProtected(model, span)) continue;
    const key = sentenceAt(model, span.start)?.start ?? -1 - span.start;
    const group = groups.get(key) ?? [];
    group.push(span);
    groups.set(key, group);
  }
  for (const dashes of groups.values()) {
    const [first, second] = dashes;
    const pair = first && second ? { start: first.start, end: second.end } : undefined;
    // A pair around protected text such as inline code is reported as two single dashes.
    if (dashes.length === 2 && first && second && pair && !overlapsProtected(model, pair)) {
      // One finding for the whole pair, so accepting it can never leave a lone parenthesis.
      const span = pair;
      const inner = text.slice(first.end, second.start);
      drafts.push({
        span,
        message: MESSAGES.pair,
        options: [
          { label: "parentheses", edit: replaceSpan(span, ` (${inner}) `) },
          { label: "commas", edit: replaceSpan(span, `, ${inner}, `) },
        ],
      });
      continue;
    }
    const sentenceEnd = sentenceAt(model, (first as Span).start)?.end ?? text.length;
    dashes.forEach((dash, i) => {
      drafts.push(single(text, dash, dashes[i + 1]?.start ?? sentenceEnd));
    });
  }
  return drafts.sort((a, b) => a.span.start - b.span.start);
}

export const emDash: Rule = {
  id: "em-dash",
  name: "Em dash",
  category: "punctuation",
  kind: "suggestion",
  signal: "weak",
  summary:
    "Chatbots use the em dash far more than most writers, where a comma, period or colon would do.",
  why: 'Chatbot prose leans on the long dash to join clauses, often several times in one paragraph. Many careful writers use it too, so a single dash means little; it is only worth checking when they pile up. Wikipedia\'s Signs of AI writing page lists heavy em dash use. A comma, a period or a colon is offered in its place, the one that fits first: a period before a clause that can stand alone, a colon before a short closing phrase, a comma before a joining word such as "and", and parentheses, or else commas, for a pair of dashes around a phrase. Dashes at the start of a line, as in dialogue or an attribution, and dashes between numbers are left alone.',
  examples: [
    {
      input: "The bridge is old \u2014 it opened in 1932.",
      output: "The bridge is old. It opened in 1932.",
    },
    {
      input: "The bridge\u2014now closed\u2014was red.",
      output: "The bridge (now closed) was red.",
    },
    {
      input: "The bridge has one flaw \u2014 rust.",
      output: "The bridge has one flaw: rust.",
    },
    {
      input: "The bridge is old \u2014 but still sound.",
      output: "The bridge is old, but still sound.",
    },
    {
      input:
        "\u2014 Who is there?\n> Be brief.\n> \u2014 Anonymous\n\nOpen 1990\u20142000 and 9 \u2014 5.",
      flagged: [],
    },
  ],
  detect: detectDashes,
};
