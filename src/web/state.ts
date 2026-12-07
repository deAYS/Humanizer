import type { Analysis, ApplyResult, Finding, Rule, Segment, Span } from "../core/index.ts";
import { analyze, apply } from "../core/index.ts";
import { rules as allRules } from "../rules/index.ts";

/**
 * What the page knows about one input. `choices` maps a finding id to the option the user picked
 * (fixes start chosen with 0); `ignored` holds findings the user dismissed. Both are replaced, never
 * changed in place, so a render always sees a consistent pair.
 */
export interface ViewState {
  analysis: Analysis;
  choices: Map<string, number>;
  ignored: Set<string>;
}

export function createState(text: string, ruleSet: readonly Rule[] = allRules): ViewState {
  const analysis = analyze(text, ruleSet);
  const choices = new Map<string, number>();
  for (const f of analysis.findings) if (f.kind === "fix") choices.set(f.id, 0);
  return { analysis, choices, ignored: new Set() };
}

function findingOf(state: ViewState, id: string): Finding {
  const f = state.analysis.findings.find((x) => x.id === id);
  if (!f) throw new Error(`No finding has the id "${id}".`);
  return f;
}

/**
 * Chooses `optionIndex` (default 0) for a finding, or removes the choice when that option is
 * already chosen. Without an index, any existing choice is removed: Undo for an accepted
 * suggestion, Undo and Redo for a fix.
 */
export function toggle(state: ViewState, findingId: string, optionIndex?: number): ViewState {
  const f = findingOf(state, findingId);
  if (f.options.length === 0) throw new Error(`Finding "${findingId}" has no options to choose.`);
  const index = optionIndex ?? 0;
  if (!f.options[index]) throw new Error(`Finding "${findingId}" has no option ${index}.`);

  const current = state.choices.get(findingId);
  const choices = new Map(state.choices);
  const undo = optionIndex === undefined ? current !== undefined : current === index;
  if (undo) choices.delete(findingId);
  else choices.set(findingId, index);

  const ignored = new Set(state.ignored);
  ignored.delete(findingId);
  return { analysis: state.analysis, choices, ignored };
}

/** Dismisses a finding, or brings it back. Dismissing also drops its choice. */
export function ignore(state: ViewState, findingId: string): ViewState {
  findingOf(state, findingId);
  const ignored = new Set(state.ignored);
  const choices = new Map(state.choices);
  if (ignored.has(findingId)) {
    ignored.delete(findingId);
  } else {
    ignored.add(findingId);
    choices.delete(findingId);
  }
  return { analysis: state.analysis, choices, ignored };
}

export function result(state: ViewState): ApplyResult {
  const choices = [...state.choices].map(([findingId, optionIndex]) => ({
    findingId,
    optionIndex,
  }));
  return apply(state.analysis, choices);
}

/** Suggestions with no choice that are neither ignored nor hidden by a deletion. */
export function pendingSuggestions(state: ViewState, r: ApplyResult): string[] {
  const covered = new Set(r.covered);
  return state.analysis.findings
    .filter(
      (f) =>
        f.kind === "suggestion" &&
        !state.choices.has(f.id) &&
        !state.ignored.has(f.id) &&
        !covered.has(f.id),
    )
    .map((f) => f.id);
}

/** Takes the first option of every pending suggestion; other choices stay as they are. */
export function acceptAllSuggestions(state: ViewState): ViewState {
  const pending = pendingSuggestions(state, result(state));
  if (pending.length === 0) return state;
  const choices = new Map(state.choices);
  for (const id of pending) choices.set(id, 0);
  return { analysis: state.analysis, choices, ignored: state.ignored };
}

/** Pending suggestions from one rule, in footnote order. */
export function pendingForRule(state: ViewState, r: ApplyResult, ruleId: string): string[] {
  const ids = new Set(state.analysis.findings.filter((f) => f.ruleId === ruleId).map((f) => f.id));
  return pendingSuggestions(state, r).filter((id) => ids.has(id));
}

/** "Accept all" for one rule: the first option of each of its pending suggestions. */
export function acceptRuleSuggestions(state: ViewState, ruleId: string): ViewState {
  const pending = pendingForRule(state, result(state), ruleId);
  if (pending.length === 0) return state;
  const choices = new Map(state.choices);
  for (const id of pending) choices.set(id, 0);
  return { analysis: state.analysis, choices, ignored: state.ignored };
}

/**
 * What an ignore remembers across a re-check of edited text: the rule and the words it matched.
 * Finding ids hold offsets, which an edit moves.
 */
export function ignoreKey(f: Pick<Finding, "ruleId" | "excerpt">): string {
  return `${f.ruleId}\u0000${f.excerpt}`;
}

/**
 * Keys with the number of findings that hold each one. Two ignored matches of the same words count
 * twice, so taking one of them back leaves the other remembered.
 */
export type KeyCounts = Map<string, number>;

export function countKeys(keys: Iterable<string>): KeyCounts {
  const out: KeyCounts = new Map();
  for (const k of keys) out.set(k, (out.get(k) ?? 0) + 1);
  return out;
}

/**
 * Where a span of the input lands in the output text. Removed words map to the place they were;
 * words added inside the span, or right at its end (a replacement), are part of it.
 */
export function outputSpan(segments: readonly Segment[], span: Span): Span {
  let orig = 0;
  let out = 0;
  let start: number | undefined;
  let end: number | undefined;
  for (const s of segments) {
    const len = s.text.length;
    if (s.type === "ins") {
      if (end !== undefined && orig === span.end) end += len;
      out += len;
      continue;
    }
    const kept = s.type === "same";
    if (start === undefined && span.start < orig + len) {
      start = out + (kept ? Math.max(0, span.start - orig) : 0);
    }
    if (start !== undefined && end === undefined && span.end <= orig + len) {
      end = out + (kept ? Math.max(0, span.end - orig) : 0);
    }
    if (end !== undefined && orig + len > span.end) break;
    orig += len;
    if (kept) out += len;
  }
  start ??= out;
  end ??= out;
  return { start, end: Math.max(start, end) };
}

/** What review remembers across a re-check of edited text. */
export interface KeptKeys {
  /** Findings the user ignored. */
  ignored: KeyCounts;
  /** Fixes the user undid. */
  reverted: KeyCounts;
}

/**
 * The keys of every ignored finding and every undone fix, for the re-check after an edit. Edit
 * loads the result, so a finding whose words an accepted change touched is also keyed by its
 * words as they read in the result ("serves as a testament to" becomes "is a testament to").
 */
export function keptKeys(view: ViewState, r: ApplyResult): KeptKeys {
  const covered = new Set(r.covered);
  const kept: KeptKeys = { ignored: new Map(), reverted: new Map() };
  for (const f of view.analysis.findings) {
    if (covered.has(f.id)) continue;
    const into = view.ignored.has(f.id)
      ? kept.ignored
      : f.kind === "fix" && !view.choices.has(f.id)
        ? kept.reverted
        : null;
    if (!into) continue;
    const at = outputSpan(r.segments, f.span);
    const words = r.text.slice(at.start, at.end);
    const keys = new Set([ignoreKey(f)]);
    if (words !== "") keys.add(ignoreKey({ ruleId: f.ruleId, excerpt: words }));
    for (const k of keys) into.set(k, (into.get(k) ?? 0) + 1);
  }
  return kept;
}

/** The findings that match a key, in text order, each key used as many times as it was counted. */
function matching(
  state: ViewState,
  keys: ReadonlyMap<string, number>,
  skip?: (f: Finding) => boolean,
): Finding[] {
  const left = new Map(keys);
  return state.analysis.findings.filter((f) => {
    if (skip?.(f)) return false;
    const k = ignoreKey(f);
    const n = left.get(k) ?? 0;
    if (n <= 0) return false;
    left.set(k, n - 1);
    return true;
  });
}

/** Ignores the findings whose rule and words match a key, as if the user had ignored them again. */
export function preIgnore(state: ViewState, keys: ReadonlyMap<string, number>): ViewState {
  const hits = matching(state, keys, (f) => state.ignored.has(f.id));
  if (hits.length === 0) return state;
  const ignored = new Set(state.ignored);
  const choices = new Map(state.choices);
  for (const f of hits) {
    ignored.add(f.id);
    choices.delete(f.id);
  }
  return { analysis: state.analysis, choices, ignored };
}

/** Undoes the fixes whose rule and words match a key, as if the user had undone them again. */
export function preRevert(state: ViewState, keys: ReadonlyMap<string, number>): ViewState {
  const hits = matching(
    state,
    keys,
    (f) => f.kind !== "fix" || state.ignored.has(f.id) || !state.choices.has(f.id),
  );
  if (hits.length === 0) return state;
  const choices = new Map(state.choices);
  for (const f of hits) choices.delete(f.id);
  return { analysis: state.analysis, choices, ignored: state.ignored };
}

/** A fresh check of edited text with the ignores and undone fixes from before applied again. */
export function recheck(
  text: string,
  kept: KeptKeys,
  ruleSet: readonly Rule[] = allRules,
): ViewState {
  return preRevert(preIgnore(createState(text, ruleSet), kept.ignored), kept.reverted);
}

/** Footnote numbers in order of span start. They depend only on the analysis. */
export function numberFindings(analysis: Analysis): Map<string, number> {
  return new Map(analysis.findings.map((f, i) => [f.id, i + 1]));
}

/** Findings by kind, leaving out ignored ones and ones hidden by a deletion. */
export interface Counts {
  /** Fixes in the output; an undone fix is not counted. */
  fixed: number;
  /** Suggestions, accepted or not. */
  suggestions: number;
  /** The suggestions whose edit is in the output. A blocked choice is not counted. */
  accepted: number;
  /** Flags. */
  review: number;
}

export function counts(state: ViewState, r: ApplyResult): Counts {
  const applied = new Set(r.applied);
  const covered = new Set(r.covered);
  const c: Counts = { fixed: 0, suggestions: 0, accepted: 0, review: 0 };
  for (const f of state.analysis.findings) {
    if (covered.has(f.id) || state.ignored.has(f.id)) continue;
    if (f.kind === "fix") {
      if (applied.has(f.id)) c.fixed++;
    } else if (f.kind === "suggestion") {
      c.suggestions++;
      if (applied.has(f.id)) c.accepted++;
    } else {
      c.review++;
    }
  }
  return c;
}
