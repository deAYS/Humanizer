import { indexAt } from "./text-model.ts";
import type { Edit, Sentence, Span, TextModel } from "./types.ts";

export function replaceSpan(span: Span, replacement: string): Edit {
  return { start: span.start, end: span.end, replacement };
}

/** Gives `replacement` an initial capital when `source` has one. */
export function matchCase(source: string, replacement: string): string {
  if (!/^\p{Lu}/u.test(source)) return replacement;
  return replacement.charAt(0).toUpperCase() + replacement.slice(1);
}

const PUNCTUATION_AFTER = /[.,;:!?)\]]/;

/** Removes `span` plus one adjacent space, so no double space or stray edge space remains. */
export function removeSpan(text: string, span: Span, opts?: { capitalizeNext?: boolean }): Edit {
  const before = text[span.start - 1];
  const after = text[span.end];
  let { start, end } = span;
  const lineStart = before === undefined || before === "\n";
  const lineEnd = after === undefined || after === "\r" || after === "\n";
  if (after === " " && (before === " " || lineStart)) end++;
  else if (before === " " && (lineEnd || PUNCTUATION_AFTER.test(after as string))) start--;
  const edit: Edit = { start, end, replacement: "" };
  if (opts?.capitalizeNext) edit.capitalizeNext = true;
  return edit;
}

/**
 * Removes a sentence. Inside a paragraph it takes the whitespace after it, or before it when it
 * is the last one. An only sentence takes its whole paragraph and one line break run with it.
 */
export function removeSentence(model: TextModel, s: Sentence): Edit {
  const i = indexAt(model.sentences, s.start);
  if (i === -1) throw new Error("removeSentence was given a sentence that is not in the model.");
  const prev = model.sentences[i - 1];
  const next = model.sentences[i + 1];
  if (next && next.paragraph === s.paragraph)
    return { start: s.start, end: next.start, replacement: "" };
  if (prev && prev.paragraph === s.paragraph)
    return { start: prev.end, end: s.end, replacement: "" };

  const { text } = model;
  const p = model.paragraphs[s.paragraph] ?? s;
  let left = p.start;
  while (left > 0 && isGap(text[left - 1] as string)) left--;
  let right = p.end;
  while (right < text.length && isGap(text[right] as string)) right++;
  const { trimLeft, skipRight } = collapseGap(
    text.slice(left, p.start),
    left === 0,
    text.slice(p.end, right),
    right === text.length,
  );
  return { start: p.start - trimLeft, end: p.end + skipRight, replacement: "" };
}

/** Whitespace that collapsing may remove: spaces, tabs and line breaks. */
export function isGap(ch: string): boolean {
  return ch === " " || ch === "\t" || ch === "\n" || ch === "\r";
}

function isBreak(ch: string | undefined): boolean {
  return ch === "\n" || ch === "\r";
}

function countBreaks(s: string): number {
  let n = 0;
  for (const ch of s) if (ch === "\n") n++;
  return n;
}

/**
 * Decides how much whitespace to drop around a deletion so it leaves no double space, no space
 * at a line edge and no extra blank line. `left` is the whitespace run just before the deletion
 * in the output and `right` the run just after it; `leftAtStart` and `rightAtEnd` say whether
 * the runs reach the start or end of the text. Line breaks are only ever removed whole, so
 * "\r\n" stays "\r\n".
 */
export function collapseGap(
  left: string,
  leftAtStart: boolean,
  right: string,
  rightAtEnd: boolean,
): { trimLeft: number; skipRight: number } {
  let hb = 0;
  while (hb < left.length && !isBreak(left[left.length - 1 - hb])) hb++;
  let ha = 0;
  while (ha < right.length && !isBreak(right[ha])) ha++;
  const atLineStart = hb < left.length || leftAtStart;
  const atLineEnd = ha < right.length || rightAtEnd;

  if (!atLineStart && !atLineEnd) return { trimLeft: 0, skipRight: hb > 0 ? ha : 0 };
  if (!atLineEnd) return { trimLeft: 0, skipRight: ha };
  if (!atLineStart) return { trimLeft: hb, skipRight: ha };

  // The deletion emptied its line. Keep the longer of the two line break runs around it.
  const nextLineStart = right.lastIndexOf("\n") + 1;
  if (leftAtStart && rightAtEnd) return { trimLeft: left.length, skipRight: right.length };
  if (leftAtStart) return { trimLeft: left.length, skipRight: nextLineStart };
  // Start at the line ending of the previous line, so its trailing spaces are left alone.
  let firstBreak = 0;
  while (!isBreak(left[firstBreak])) firstBreak++;
  const fromPrevLineEnd = left.length - firstBreak;
  if (rightAtEnd) return { trimLeft: fromPrevLineEnd, skipRight: ha };
  if (countBreaks(left) >= countBreaks(right)) return { trimLeft: hb, skipRight: nextLineStart };
  return { trimLeft: fromPrevLineEnd, skipRight: ha };
}
