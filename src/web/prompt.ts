import type { Analysis, ApplyResult, Sentence, Span } from "../core/index.ts";
import { buildModel } from "../core/index.ts";
import { rules } from "../rules/index.ts";
import { straightenResult } from "./quotes.ts";
import type { ViewState } from "./state.ts";

export const PROMPT_INTRO =
  "Rewrite the passages below so they read like a person wrote them. Keep the meaning and the facts. Use plain words, vary the sentence length, and cut anything that only adds emphasis. Do not add new information. Return only the rewritten passages, numbered the same way.";

const summaries = new Map(rules.map((r) => [r.id, r.summary]));

/** Index of the first sentence that ends after `offset`. Sentences are sorted and disjoint. */
function firstEndingAfter(sentences: readonly Sentence[], offset: number): number {
  let lo = 0;
  let hi = sentences.length;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    if ((sentences[mid] as Sentence).end > offset) hi = mid;
    else lo = mid + 1;
  }
  return lo;
}

/** The sentences a span touches, as one input range; the span itself when no sentence holds it. */
function passageOf(sentences: readonly Sentence[], span: Span): Span {
  const last = Math.max(span.start, span.end - 1);
  const first = sentences[firstEndingAfter(sentences, span.start)];
  const final = sentences[firstEndingAfter(sentences, last)];
  if (!first || first.start > last) return span;
  const end = final && final.start <= last ? final.end : span.end;
  return { start: Math.min(first.start, span.start), end: Math.max(end, span.end) };
}

/**
 * The output text that stands for input range [start, end): kept text inside the range plus the
 * replacements of edits that end inside it.
 */
function outputSlice(r: ApplyResult, start: number, end: number): string {
  let pos = 0;
  let out = "";
  for (const s of r.segments) {
    if (s.type === "ins") {
      if (pos > start && pos <= end) out += s.text;
      continue;
    }
    const from = pos;
    pos += s.text.length;
    if (s.type === "same" && pos > start && from < end) {
      out += s.text.slice(Math.max(0, start - from), Math.min(s.text.length, end - from));
    }
  }
  return out.replace(/\s+/g, " ").trim();
}

interface Entry extends Span {
  problems: string[];
}

/**
 * A prompt for a chatbot rewrite: the instructions, then every sentence that still holds a flag
 * or a suggestion nobody accepted or ignored, quoted as it reads in the output, with what is wrong
 * with it. Returns "" when nothing is left.
 */
export function rewritePrompt(
  analysis: Analysis,
  result: ApplyResult,
  ignored: ReadonlySet<string> = new Set(),
): string {
  const settled = new Set([
    ...result.applied,
    ...result.blocked.map((b) => b.findingId),
    ...result.covered,
    ...ignored,
  ]);
  const open = analysis.findings.filter((f) => f.kind !== "fix" && !settled.has(f.id));
  if (open.length === 0) return "";

  const { sentences } = buildModel(analysis.text);
  const entries: Entry[] = [];
  for (const f of open) {
    const p = passageOf(sentences, f.span);
    const problem = summaries.get(f.ruleId) ?? f.message;
    // Findings arrive by span start, so a passage can only overlap the latest entries.
    const hit = entries.find((e) => p.start < e.end && e.start < p.end);
    if (hit) {
      hit.start = Math.min(hit.start, p.start);
      hit.end = Math.max(hit.end, p.end);
      if (!hit.problems.includes(problem)) hit.problems.push(problem);
    } else {
      entries.push({ ...p, problems: [problem] });
    }
  }

  const blocks: string[] = [];
  for (const e of entries.sort((a, b) => a.start - b.start)) {
    const passage = outputSlice(result, e.start, e.end);
    if (passage === "") continue;
    const lines = e.problems.map((p) => `   Problem: ${p}`);
    blocks.push(`${blocks.length + 1}. "${passage}"\n${lines.join("\n")}`);
  }
  if (blocks.length === 0) return "";
  return `${PROMPT_INTRO}\n\n${blocks.join("\n\n")}`;
}

export interface CopyTexts {
  /** The result as the page shows it: with straight quotes when that setting is on. */
  shown: ApplyResult;
  /** What Copy result copies. */
  text: string;
  /** What Copy rewrite prompt copies, quoting the same shown text. */
  prompt: string;
}

/** Both copy buttons' texts, built from one shown result so they never disagree. */
export function copyTexts(view: ViewState, r: ApplyResult, straighten: boolean): CopyTexts {
  const shown = straighten ? straightenResult(r) : r;
  return { shown, text: shown.text, prompt: rewritePrompt(view.analysis, shown, view.ignored) };
}
