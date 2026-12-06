import { matchCase, removeSpan, replaceSpan } from "../core/edits.ts";
import { indexAt, overlapsAny, sentenceAt } from "../core/text-model.ts";
import type { Draft, Edit, Option, Rule, Span, TextModel } from "../core/types.ts";

export interface PhraseOption {
  label: string;
  /** May use $1 to $9 for the pattern's groups. Gets an initial capital when the match has one. */
  replacement: string;
  /** Uppercase the first letter after this replacement, as for a period. */
  capitalizeNext?: boolean;
}

export interface PhrasePattern {
  /** Word-bounded by the author. The helper adds the g and i flags; the y flag is refused. */
  re: RegExp;
  /** One sentence for the finding. Defaults to the rule's summary. */
  message?: string;
  options?: PhraseOption[];
  /** Adds a first option, labelled "remove", that deletes the match and one space next to it. */
  remove?: boolean;
  /** With `remove`: uppercase the first letter after the removed text. */
  capitalizeNext?: boolean;
  /** Only accept matches that begin a sentence, ignoring leading quotes or brackets. */
  sentenceStart?: boolean;
  /** Only accept matches that begin a paragraph's text, ignoring leading quotes or brackets. */
  paragraphStart?: boolean;
  /** Do not add the i flag. */
  caseSensitive?: boolean;
  /**
   * Skip a match that starts with a capital letter, as a name does ("Jennifer Garner",
   * "Pivotal Software"), unless it starts a sentence and the next word is in lower case.
   */
  skipProperNouns?: boolean;
}

/** What may stand between a sentence start and a match that counts as starting it. */
const LEADING = /^["'“‘([*_]*$/u;

function compile(p: PhrasePattern): RegExp {
  let flags = p.re.flags;
  if (flags.includes("y")) throw new Error(`Pattern ${p.re} must not use the sticky (y) flag.`);
  if (!flags.includes("g")) flags += "g";
  if (!p.caseSensitive && !flags.includes("i")) flags += "i";
  return new RegExp(p.re.source, flags);
}

function optionCount(p: PhrasePattern): number {
  return (p.remove ? 1 : 0) + (p.options?.length ?? 0);
}

function checkPattern(meta: Omit<Rule, "detect">, p: PhrasePattern): void {
  const n = optionCount(p);
  if (meta.kind === "fix" && n !== 1) {
    throw new Error(`Rule "${meta.id}" is a fix, so pattern ${p.re} needs exactly one option.`);
  }
  if (meta.kind === "suggestion" && n < 1) {
    throw new Error(`Rule "${meta.id}" is a suggestion, so pattern ${p.re} needs an option.`);
  }
  if (meta.kind === "flag" && n > 0) {
    throw new Error(`Rule "${meta.id}" is a flag, so pattern ${p.re} must not have options.`);
  }
}

/** Whether `offset` begins `from`'s text, allowing only leading quotes or brackets between. */
function startsAt(text: string, from: number | undefined, offset: number): boolean {
  return from !== undefined && from <= offset && LEADING.test(text.slice(from, offset));
}

function accepts(model: TextModel, p: PhrasePattern, span: Span): boolean {
  const { text } = model;
  const offset = span.start;
  const atSentenceStart = () => startsAt(text, sentenceAt(model, offset)?.start, offset);
  if (p.sentenceStart && !atSentenceStart()) return false;
  if (p.paragraphStart) {
    const paragraph = model.paragraphs[indexAt(model.paragraphs, offset)];
    if (!startsAt(text, paragraph?.contentStart, offset)) return false;
  }
  if (p.skipProperNouns && /^\p{Lu}/u.test(text.slice(offset, offset + 1))) {
    if (!atSentenceStart() || !/^ \p{Ll}/u.test(text.slice(span.end, span.end + 2))) return false;
  }
  return true;
}

function expand(replacement: string, m: RegExpExecArray): string {
  const filled = replacement.replace(/\$([1-9])/g, (_, d: string) => m[Number(d)] ?? "");
  return matchCase(m[0], filled);
}

function optionsFor(model: TextModel, p: PhrasePattern, span: Span, m: RegExpExecArray): Option[] {
  const options: Option[] = [];
  if (p.remove) {
    const edit = removeSpan(model.text, span, p.capitalizeNext ? { capitalizeNext: true } : {});
    // A leading phrase after a quote or bracket keeps its space under removeSpan; take it too.
    const leading = p.sentenceStart || p.paragraphStart;
    if (leading && edit.end === span.end && model.text[span.end] === " ") edit.end++;
    options.push({ label: "remove", edit });
  }
  for (const o of p.options ?? []) {
    const edit: Edit = replaceSpan(span, expand(o.replacement, m));
    if (o.capitalizeNext) edit.capitalizeNext = true;
    options.push({ label: o.label, edit });
  }
  return options;
}

/** Inserts a span that overlaps none of `spans`, keeping them sorted. */
function insertSorted(spans: Span[], span: Span): void {
  let i = spans.length;
  while (i > 0 && (spans[i - 1] as Span).start > span.start) i--;
  spans.splice(i, 0, span);
}

/**
 * A rule made of phrase patterns. Each match becomes a draft whose options come from the
 * pattern. A match that overlaps one already taken, by this or an earlier pattern, is dropped.
 */
export function phraseRule(meta: Omit<Rule, "detect">, patterns: PhrasePattern[]): Rule {
  for (const p of patterns) checkPattern(meta, p);
  const compiled = patterns.map((p) => ({ p, re: compile(p) }));

  const detect = (model: TextModel): Draft[] => {
    const taken: Span[] = [];
    const drafts: Draft[] = [];
    for (const { p, re } of compiled) {
      re.lastIndex = 0;
      for (let m = re.exec(model.text); m !== null; m = re.exec(model.text)) {
        if (m[0] === "") {
          re.lastIndex++;
          continue;
        }
        const span = { start: m.index, end: m.index + m[0].length };
        if (!accepts(model, p, span) || overlapsAny(taken, span)) continue;
        insertSorted(taken, span);
        const draft: Draft = { span, message: p.message ?? meta.summary };
        if (meta.kind !== "flag") draft.options = optionsFor(model, p, span, m);
        drafts.push(draft);
      }
    }
    return drafts.sort((a, b) => a.span.start - b.span.start);
  };

  return { ...meta, detect };
}
