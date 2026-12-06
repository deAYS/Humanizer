import type { ApplyResult, Segment, Span } from "../core/index.ts";
import { buildModel } from "../core/index.ts";

/** Curly and low-9 quote marks and their straight forms. Primes and guillemets are not quotes. */
const STRAIGHT: Record<string, string> = {
  "\u201C": '"',
  "\u201D": '"',
  "\u201E": '"',
  "\u201F": '"',
  "\u2018": "'",
  "\u2019": "'",
  "\u201A": "'",
  "\u201B": "'",
};

const CURLY = /[\u201C-\u201F\u2018-\u201B]/;

/**
 * Replaces curly quotes with straight ones outside `protectedSpans`. Every mark is one UTF-16
 * unit before and after, so offsets into the text stay valid.
 */
export function straightenQuotes(text: string, protectedSpans: readonly Span[]): string {
  if (!CURLY.test(text)) return text;
  const spans = [...protectedSpans].sort((a, b) => a.start - b.start);
  let out = "";
  let next = 0;
  for (let i = 0; i < text.length; i++) {
    while (next < spans.length && (spans[next] as Span).end <= i) next++;
    const span = spans[next];
    const ch = text[i] as string;
    const inside = span !== undefined && span.start <= i;
    out += inside ? ch : (STRAIGHT[ch] ?? ch);
  }
  return out;
}

/**
 * Straightens the quotes in an apply result: the output text and the segments that are part of
 * it. Deleted text is shown as it was. Protected spans are found in the output, where code and
 * URLs sit unchanged.
 */
export function straightenResult(r: ApplyResult): ApplyResult {
  const text = straightenQuotes(r.text, buildModel(r.text).protected);
  if (text === r.text) return r;
  let at = 0;
  const segments = r.segments.map((s): Segment => {
    if (s.type === "del") return s;
    const piece = text.slice(at, at + s.text.length);
    at += s.text.length;
    return { ...s, text: piece };
  });
  return { ...r, text, segments };
}
