import type { BlockKind, Paragraph, Sentence, Span, TextModel } from "./types.ts";

interface Line {
  start: number;
  /** End of the line's text, before any "\r" or "\n". */
  end: number;
}

const FENCE = /^ {0,3}(`{3,}|~{3,})/;
const INLINE_CODE = /``(?:(?!``).)+``|`[^`]+`/g;
const URL = /(?:https?:\/\/|www\.)\S+/gi;
const EMAIL_LOCAL = /^[A-Za-z0-9._%+-]$/;
const EMAIL_DOMAIN = /[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)*\.[A-Za-z]{2,}/y;
const BLOCK_MARKER = /^[ \t]*(?:([-*+] |\d{1,9}[.)] )|(#{1,6} )|(> ))/;
const LIST_MARKER = /^[ \t]*(?:[-*+] |\d{1,9}[.)] )/;
/** Four spaces or a tab: an indented code block, unless it carries on a list item. */
const INDENTED = /^(?: {4}| {0,3}\t)/;
/** Text indented under a list item, which keeps the item open. */
const INDENTED_ITEM = /^(?: {2,}|\t)/;
const UPPERCASE_START = /^[\p{Lu}\p{Nd}"'“‘]/u;
const CLOSERS = "\"'”’)]}";

// Compared in lower case. "no" is handled separately because "no." ends many sentences.
const ABBREVIATIONS = new Set([
  "mr",
  "mrs",
  "ms",
  "dr",
  "prof",
  "sr",
  "jr",
  "st",
  "vs",
  "etc",
  "e.g",
  "i.e",
  "u.s",
  "u.k",
  "a.m",
  "p.m",
  "fig",
  "inc",
  "ltd",
  "co",
]);

function splitLines(text: string): Line[] {
  const lines: Line[] = [];
  let start = 0;
  while (start <= text.length) {
    const nl = text.indexOf("\n", start);
    const rawEnd = nl === -1 ? text.length : nl;
    const end = rawEnd > start && text[rawEnd - 1] === "\r" ? rawEnd - 1 : rawEnd;
    lines.push({ start, end });
    if (nl === -1) break;
    start = nl + 1;
  }
  return lines;
}

function trimUrl(url: string): string {
  let end = url.length;
  while (end > 0) {
    const ch = url[end - 1] as string;
    if (".,;:!?".includes(ch)) {
      end--;
    } else if (ch === ")" && count(url, 0, end, ")") > count(url, 0, end, "(")) {
      end--;
    } else {
      break;
    }
  }
  return url.slice(0, end);
}

function count(s: string, from: number, to: number, ch: string): number {
  let n = 0;
  for (let i = from; i < to; i++) if (s[i] === ch) n++;
  return n;
}

/** Sorts spans and merges the overlapping ones, so the lookups below can use them. */
export function mergeSpans(spans: readonly Span[]): Span[] {
  const sorted = [...spans].sort((a, b) => a.start - b.start || a.end - b.end);
  const merged: Span[] = [];
  for (const span of sorted) {
    const last = merged[merged.length - 1];
    if (last && span.start < last.end) last.end = Math.max(last.end, span.end);
    else merged.push({ ...span });
  }
  return merged;
}

/**
 * Scans lines once: finds fenced code, indented code and front matter, collects the lines left
 * for prose.
 */
function scanBlocks(text: string, lines: Line[]) {
  const protectedSpans: Span[] = [];
  const proseLines: Line[] = [];
  let i = 0;

  const first = lines[0];
  if (first && text.slice(first.start, first.end) === "---") {
    for (let j = 1; j < lines.length; j++) {
      const line = lines[j] as Line;
      if (text.slice(line.start, line.end) === "---") {
        protectedSpans.push({ start: 0, end: line.end });
        i = j + 1;
        break;
      }
    }
  }

  // Whether the line before is blank or the start of the text, and whether a list item is open.
  let afterBlank = true;
  let inList = false;
  while (i < lines.length) {
    const line = lines[i] as Line;
    const lineText = text.slice(line.start, line.end);
    const blank = lineText.trim() === "";
    if (afterBlank && !inList && INDENTED.test(lineText) && !blank && !LIST_MARKER.test(lineText)) {
      // An indented code block runs to its last indented line; blank lines inside it belong to it.
      let last = i;
      for (let j = i + 1; j < lines.length; j++) {
        const candidate = text.slice((lines[j] as Line).start, (lines[j] as Line).end);
        if (INDENTED.test(candidate) && candidate.trim() !== "") last = j;
        else if (candidate.trim() !== "") break;
      }
      const end = (lines[last] as Line).end;
      protectedSpans.push({ start: line.start, end });
      proseLines.push({ start: end, end });
      i = last + 1;
      afterBlank = false;
      continue;
    }
    const fence = FENCE.exec(lineText);
    const open = fence?.[1];
    // CommonMark: the info string of a backtick fence may not contain a backtick.
    const badInfo = open?.[0] === "`" && lineText.includes("`", (fence?.[0] ?? "").length);
    if (!open || badInfo) {
      proseLines.push(line);
      i++;
      // A list item stays open through blank and indented lines, and through lines that carry
      // on its text; a paragraph that starts after a blank line closes it.
      if (LIST_MARKER.test(lineText)) inList = true;
      else if (!blank && afterBlank && !INDENTED_ITEM.test(lineText)) inList = false;
      afterBlank = blank;
      continue;
    }
    const marker = open[0] as string;
    let end = text.length;
    let next = lines.length;
    for (let j = i + 1; j < lines.length; j++) {
      const candidate = lines[j] as Line;
      const body = text.slice(candidate.start, candidate.end);
      const close = FENCE.exec(body)?.[1];
      if (close?.[0] === marker && close.length >= open.length && body.trim() === close) {
        end = candidate.end;
        next = j + 1;
        break;
      }
    }
    protectedSpans.push({ start: line.start, end });
    // An empty line stands in for the block so it ends the paragraph before it.
    proseLines.push({ start: end, end });
    i = next;
    // A fenced block ends any paragraph, so an indented block may follow it directly.
    afterBlank = true;
  }
  return { protectedSpans, proseLines };
}

function inlineSpans(text: string, lines: Line[]): Span[] {
  const spans: Span[] = [];
  for (const line of lines) {
    const body = text.slice(line.start, line.end);
    for (const m of body.matchAll(INLINE_CODE)) {
      spans.push({ start: line.start + m.index, end: line.start + m.index + m[0].length });
    }
    for (const m of body.matchAll(URL)) {
      const url = trimUrl(m[0]);
      spans.push({ start: line.start + m.index, end: line.start + m.index + url.length });
    }
    for (const e of emailSpans(body)) {
      spans.push({ start: line.start + e.start, end: line.start + e.end });
    }
  }
  return spans;
}

/**
 * Email addresses in `body`. The search starts from each "@" and grows left and right, so a
 * long run of letters with no "@" costs nothing; a regex tried at every offset would rescan
 * the run from each one.
 */
function emailSpans(body: string): Span[] {
  const spans: Span[] = [];
  let lastEnd = 0;
  for (let at = body.indexOf("@"); at !== -1; at = body.indexOf("@", at + 1)) {
    if (at < lastEnd) continue;
    let start = at;
    while (start > lastEnd && EMAIL_LOCAL.test(body[start - 1] as string)) start--;
    if (start === at) continue;
    EMAIL_DOMAIN.lastIndex = at + 1;
    const m = EMAIL_DOMAIN.exec(body);
    if (!m) continue;
    lastEnd = at + 1 + m[0].length;
    spans.push({ start, end: lastEnd });
  }
  return spans;
}

function buildParagraphs(text: string, lines: Line[]): Paragraph[] {
  const paragraphs: Paragraph[] = [];
  let open: Paragraph | undefined;

  const flush = () => {
    open = undefined;
  };

  for (const line of lines) {
    const body = text.slice(line.start, line.end);
    if (body.trim() === "") {
      flush();
      continue;
    }
    const lead = body.length - body.trimStart().length;
    const start = line.start + lead;
    const end = line.start + body.trimEnd().length;
    const marker = BLOCK_MARKER.exec(body);
    if (marker) {
      const kind: BlockKind = marker[1] ? "list-item" : marker[2] ? "heading" : "quote";
      // A bare marker line such as "# " has no content, so its content starts at its end.
      const contentStart = Math.min(line.start + marker[0].length, end);
      paragraphs.push({ start, end, kind, contentStart });
      flush();
    } else if (open) {
      open.end = end;
    } else {
      open = { start, end, kind: "text", contentStart: start };
      paragraphs.push(open);
    }
  }
  return paragraphs;
}

function isAbbreviation(text: string, period: number): boolean {
  let from = period;
  while (from > 0 && /[\p{L}.]/u.test(text[from - 1] as string)) from--;
  const token = text.slice(from, period);
  if (token === "No") return true;
  if (/^\p{Lu}$/u.test(token)) return true;
  return ABBREVIATIONS.has(token.toLowerCase());
}

/** Index of the first span ending after `offset`, or spans.length. Spans must be sorted and non-overlapping. */
function firstEndingAfter(spans: readonly Span[], offset: number): number {
  let lo = 0;
  let hi = spans.length;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    if ((spans[mid] as Span).end > offset) hi = mid;
    else lo = mid + 1;
  }
  return lo;
}

/** Index of the span containing `offset`, or -1. Spans must be sorted and non-overlapping. */
export function indexAt(spans: readonly Span[], offset: number): number {
  const i = firstEndingAfter(spans, offset);
  const span = spans[i];
  return span && span.start <= offset ? i : -1;
}

/** Whether `span` overlaps any of `spans`, which must be sorted and non-overlapping. */
export function overlapsAny(spans: readonly Span[], span: Span): boolean {
  const hit = spans[firstEndingAfter(spans, span.start)];
  return hit !== undefined && hit.start < span.end;
}

function insideAny(spans: Span[], offset: number): boolean {
  return indexAt(spans, offset) !== -1;
}

function splitSentences(
  text: string,
  paragraph: Paragraph,
  index: number,
  protectedSpans: Span[],
): Sentence[] {
  const result: Sentence[] = [];
  const { end } = paragraph;
  let sentenceStart = paragraph.contentStart;

  const push = (from: number, to: number) => {
    let s = from;
    let e = to;
    while (s < e && /\s/.test(text[s] as string)) s++;
    while (e > s && /\s/.test(text[e - 1] as string)) e--;
    if (s < e) result.push({ start: s, end: e, paragraph: index });
  };

  let i = paragraph.contentStart;
  while (i < end) {
    const ch = text[i] as string;
    if (!".!?".includes(ch) || insideAny(protectedSpans, i)) {
      i++;
      continue;
    }
    let j = i;
    while (j < end && ".!?".includes(text[j] as string)) j++;
    const lastTerminator = j - 1;
    while (j < end && CLOSERS.includes(text[j] as string)) j++;

    const atEnd = j >= end;
    let k = j;
    while (k < end && /\s/.test(text[k] as string)) k++;
    const spaced = k > j;
    const startsSentence = k < end && UPPERCASE_START.test(text.slice(k, k + 2));
    const singlePeriod = lastTerminator === i && ch === ".";

    if (!atEnd && spaced && startsSentence && !(singlePeriod && isAbbreviation(text, i))) {
      push(sentenceStart, j);
      sentenceStart = k;
    }
    i = j;
  }
  push(sentenceStart, end);
  return result;
}

function findQuoted(text: string, paragraph: Paragraph): Span[] {
  const spans: Span[] = [];
  let straight = -1;
  let curly = -1;
  for (let i = paragraph.start; i < paragraph.end; i++) {
    const ch = text[i];
    if (ch === '"') {
      if (straight !== -1) {
        spans.push({ start: straight, end: i + 1 });
        straight = -1;
      } else if (i === paragraph.start || !/[\p{L}\p{N}]/u.test(text[i - 1] as string)) {
        // A quote glued to a letter or digit, as in 12", is not an opening mark.
        straight = i;
      }
    } else if (ch === "“") {
      curly = i;
    } else if (ch === "”" && curly !== -1) {
      spans.push({ start: curly, end: i + 1 });
      curly = -1;
    }
  }
  return spans.sort((a, b) => a.start - b.start);
}

export function buildModel(text: string): TextModel {
  const lines = splitLines(text);
  const { protectedSpans, proseLines } = scanBlocks(text, lines);
  const merged = mergeSpans([...protectedSpans, ...inlineSpans(text, proseLines)]);
  const paragraphs = buildParagraphs(text, proseLines);
  const sentences = paragraphs.flatMap((p, i) => splitSentences(text, p, i, merged));
  const quoted = paragraphs.flatMap((p) => findQuoted(text, p));
  return { text, protected: merged, paragraphs, sentences, quoted };
}

export function overlapsProtected(model: TextModel, span: Span): boolean {
  return overlapsAny(model.protected, span);
}

export function sentenceAt(model: TextModel, offset: number): Sentence | undefined {
  return model.sentences[indexAt(model.sentences, offset)];
}
