import { collapseGap, isGap } from "./edits.ts";
import { buildModel, indexAt, mergeSpans, overlapsAny, overlapsProtected } from "./text-model.ts";
import type {
  Analysis,
  ApplyResult,
  Choice,
  Edit,
  Finding,
  FindingKind,
  Option,
  Rule,
  Segment,
  Span,
  TextModel,
} from "./types.ts";

const KIND_ORDER: Record<FindingKind, number> = { fix: 0, suggestion: 1, flag: 2 };

function checkSpan(rule: Rule, text: string, span: Span, what: string): void {
  if (!(0 <= span.start && span.start <= span.end && span.end <= text.length)) {
    throw new Error(
      `Rule "${rule.id}" reported ${what} ${span.start}..${span.end} outside the input of length ${text.length}.`,
    );
  }
}

function checkOptions(rule: Rule, options: Option[]): void {
  const n = options.length;
  if (rule.kind === "fix" && n !== 1) {
    throw new Error(`Rule "${rule.id}" is a fix and must give exactly one option, not ${n}.`);
  }
  if (rule.kind === "suggestion" && n < 1) {
    throw new Error(`Rule "${rule.id}" is a suggestion and must give at least one option.`);
  }
  if (rule.kind === "flag" && n > 0) {
    throw new Error(`Rule "${rule.id}" is a flag and must not give options, but gave ${n}.`);
  }
}

export function analyze(text: string, rules: readonly Rule[]): Analysis {
  const model = buildModel(text);
  const quoted = mergeSpans(model.quoted);
  const findings: Finding[] = [];
  const ids = new Set<string>();

  for (const rule of rules) {
    for (const draft of rule.detect(model)) {
      const options = draft.options ?? [];
      checkOptions(rule, options);
      checkSpan(rule, text, draft.span, "a span");
      for (const o of options) checkSpan(rule, text, o.edit, "an edit");
      if (
        !rule.readsProtected &&
        (overlapsProtected(model, draft.span) ||
          options.some((o) => overlapsProtected(model, o.edit)))
      ) {
        continue;
      }

      const span = { start: draft.span.start, end: draft.span.end };
      // Nothing inside quotes is a fix: it may be quoted speech the writer meant.
      const kind = rule.kind === "fix" && overlapsAny(quoted, span) ? "suggestion" : rule.kind;
      const base = `${rule.id}@${span.start}`;
      let id = base;
      for (let n = 2; ids.has(id); n++) id = `${base}#${n}`;
      ids.add(id);

      findings.push({
        id,
        ruleId: rule.id,
        kind,
        signal: rule.signal,
        category: rule.category,
        span,
        excerpt: text.slice(span.start, span.end),
        message: draft.message,
        options,
      });
    }
  }

  findings.sort((a, b) => a.span.start - b.span.start || KIND_ORDER[a.kind] - KIND_ORDER[b.kind]);
  return { text, findings };
}

function choose(analysis: Analysis, kinds: readonly FindingKind[]): Choice[] {
  return analysis.findings
    .filter((f) => kinds.includes(f.kind) && f.options.length > 0)
    .map((f) => ({ findingId: f.id, optionIndex: 0 }));
}

/** The choices the output starts from: every fix with its only option. */
export function defaultChoices(analysis: Analysis): Choice[] {
  return choose(analysis, ["fix"]);
}

/** Every fix and every suggestion with its first option. */
export function acceptAll(analysis: Analysis): Choice[] {
  return choose(analysis, ["fix", "suggestion"]);
}

interface Chosen {
  id: string;
  edit: Edit;
  index: number;
}

/** Segments while applying; `cap` marks a place to capitalize after and `from` maps back to the input. */
type Piece =
  | { type: "same"; text: string; from: number }
  | { type: "del" | "ins"; text: string; findingId: string }
  | { type: "cap" };

function resolveChoices(analysis: Analysis, choices: readonly Choice[]): Chosen[] {
  const indexById = new Map(analysis.findings.map((f, i) => [f.id, i]));
  const seen = new Set<string>();
  const chosen: Chosen[] = [];
  for (const { findingId, optionIndex } of choices) {
    const index = indexById.get(findingId);
    if (index === undefined) throw new Error(`No finding has the id "${findingId}".`);
    if (seen.has(findingId)) throw new Error(`Finding "${findingId}" is chosen twice.`);
    seen.add(findingId);
    const option = analysis.findings[index]?.options[optionIndex];
    if (!option) throw new Error(`Finding "${findingId}" has no option ${optionIndex}.`);
    chosen.push({ id: findingId, edit: option.edit, index });
  }
  return chosen.sort(
    (a, b) => a.edit.start - b.edit.start || a.edit.end - b.edit.end || a.index - b.index,
  );
}

/** The whitespace run at the end of the output so far, and whether it reaches the start. */
function outputTail(pieces: Piece[]): { ws: string; atStart: boolean } {
  let ws = "";
  for (let i = pieces.length - 1; i >= 0; i--) {
    const p = pieces[i] as Piece;
    if (p.type === "del" || p.type === "cap") continue;
    if (p.type === "ins") return { ws, atStart: false };
    let j = p.text.length;
    while (j > 0 && isGap(p.text[j - 1] as string)) j--;
    ws = p.text.slice(j) + ws;
    if (j > 0) return { ws, atStart: false };
  }
  return { ws, atStart: true };
}

/** Moves the last `n` output characters, all whitespace in `same` pieces, into deletions. */
function trimTail(pieces: Piece[], n: number, findingId: string): void {
  for (let i = pieces.length - 1; i >= 0 && n > 0; i--) {
    const p = pieces[i] as Piece;
    if (p.type !== "same") continue;
    const take = Math.min(n, p.text.length);
    const cut = p.text.slice(p.text.length - take);
    p.text = p.text.slice(0, p.text.length - take);
    pieces.splice(i + 1, 0, { type: "del", text: cut, findingId });
    n -= take;
  }
}

const SKIP_BEFORE_CAPITAL = /[\s"'“‘([*_]/u;

function capitalizeAfter(pieces: Piece[], at: number, model: TextModel): void {
  for (let i = at + 1; i < pieces.length; i++) {
    const p = pieces[i] as Piece;
    if (p.type === "del" || p.type === "cap") continue;
    for (let j = 0; j < p.text.length; j++) {
      const ch = p.text[j] as string;
      if (SKIP_BEFORE_CAPITAL.test(ch)) continue;
      const upper = ch.toUpperCase();
      const isProtected =
        p.type === "same" && overlapsProtected(model, { start: p.from + j, end: p.from + j + 1 });
      if (upper !== ch && !isProtected) p.text = p.text.slice(0, j) + upper + p.text.slice(j + 1);
      return;
    }
  }
}

function toSegments(pieces: Piece[]): Segment[] {
  const segments: Segment[] = [];
  for (const p of pieces) {
    if (p.type === "cap" || p.text === "") continue;
    const last = segments.at(-1);
    if (p.type === "same") {
      if (last?.type === "same") last.text += p.text;
      else segments.push({ type: "same", text: p.text });
    } else if (
      last &&
      last.type !== "same" &&
      last.type === p.type &&
      last.findingId === p.findingId
    ) {
      last.text += p.text;
    } else {
      segments.push({ type: p.type, text: p.text, findingId: p.findingId });
    }
  }
  return segments;
}

function coveredFindings(analysis: Analysis, applied: Chosen[]): string[] {
  const appliedIds = new Set(applied.map((c) => c.id));
  const removing = applied
    .filter((c) => c.edit.end > c.edit.start)
    .map((c) => ({ start: c.edit.start, end: c.edit.end }));
  return analysis.findings
    .filter((f) => {
      // An applied finding stays visible so the user can still revert it.
      if (appliedIds.has(f.id)) return false;
      const by = removing[indexAt(removing, f.span.start)];
      return by !== undefined && f.span.end <= by.end;
    })
    .map((f) => f.id);
}

export function apply(analysis: Analysis, choices: readonly Choice[]): ApplyResult {
  const { text } = analysis;

  // Steps 1 and 2: the chosen edits by position; an edit overlapping an earlier one is blocked.
  const applied: Chosen[] = [];
  const blocked: { findingId: string; by: string }[] = [];
  for (const c of resolveChoices(analysis, choices)) {
    const last = applied[applied.length - 1];
    if (last && c.edit.start < last.edit.end) blocked.push({ findingId: c.id, by: last.id });
    else applied.push(c);
  }

  // Step 3, with step 5 folded in: a deletion also takes the whitespace it would strand.
  const pieces: Piece[] = [];
  let cursor = 0;
  for (let k = 0; k < applied.length; k++) {
    const { id, edit } = applied[k] as Chosen;
    if (edit.start > cursor) {
      pieces.push({ type: "same", text: text.slice(cursor, edit.start), from: cursor });
    }
    let end = edit.end;
    if (edit.replacement === "" && edit.end > edit.start) {
      const bound = applied[k + 1]?.edit.start ?? text.length;
      let r = edit.end;
      while (r < bound && isGap(text[r] as string)) r++;
      const tail = outputTail(pieces);
      const gap = collapseGap(tail.ws, tail.atStart, text.slice(edit.end, r), r === text.length);
      trimTail(pieces, gap.trimLeft, id);
      end += gap.skipRight;
    }
    if (end > edit.start)
      pieces.push({ type: "del", text: text.slice(edit.start, end), findingId: id });
    if (edit.replacement) pieces.push({ type: "ins", text: edit.replacement, findingId: id });
    if (edit.capitalizeNext) pieces.push({ type: "cap" });
    cursor = end;
  }
  if (cursor < text.length) pieces.push({ type: "same", text: text.slice(cursor), from: cursor });

  // Step 4. The model is only needed to keep protected text unchanged.
  let model: TextModel | undefined;
  for (let i = 0; i < pieces.length; i++) {
    if (pieces[i]?.type !== "cap") continue;
    model ??= buildModel(text);
    capitalizeAfter(pieces, i, model);
  }

  const segments = toSegments(pieces);
  return {
    text: segments.map((s) => (s.type === "del" ? "" : s.text)).join(""),
    segments,
    applied: applied.map((c) => c.id),
    blocked,
    covered: coveredFindings(analysis, applied),
  };
}
