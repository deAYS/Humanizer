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

/**
 * Untouched input while applying. `from` maps back to the input; `cuts` is trailing whitespace a
 * later deletion took, in text order, shown as deletions right after `text`.
 */
interface SamePiece {
  type: "same";
  text: string;
  from: number;
  cuts: { text: string; findingId: string }[];
}

/** Segments while applying; `cap` marks a place to capitalize after. */
type Piece = SamePiece | { type: "del" | "ins"; text: string; findingId: string } | { type: "cap" };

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

/**
 * The pieces of the output so far, plus its trailing whitespace kept up to date as pieces are
 * pushed and trimmed, so a deletion never rescans the output.
 */
class Output {
  readonly pieces: Piece[] = [];
  /** The whitespace run at the end of the output. */
  ws = "";
  /** Whether that run reaches the start of the output. */
  atStart = true;
  /** The `same` pieces holding `ws`, in order; only the first may hold more than whitespace. */
  private holders: SamePiece[] = [];

  same(text: string, from: number): void {
    const p: SamePiece = { type: "same", text, from, cuts: [] };
    this.pieces.push(p);
    let j = text.length;
    while (j > 0 && isGap(text[j - 1] as string)) j--;
    if (j > 0) {
      this.ws = text.slice(j);
      this.atStart = false;
      this.holders = [p];
    } else {
      this.ws += text;
      this.holders.push(p);
    }
  }

  ins(text: string, findingId: string): void {
    this.pieces.push({ type: "ins", text, findingId });
    this.ws = "";
    this.atStart = false;
    this.holders = [];
  }

  del(text: string, findingId: string): void {
    this.pieces.push({ type: "del", text, findingId });
  }

  cap(): void {
    this.pieces.push({ type: "cap" });
  }

  /** Moves the last `n` output characters, all within `ws`, into deletions. */
  trim(n: number, findingId: string): void {
    this.ws = this.ws.slice(0, this.ws.length - n);
    while (n > 0) {
      const p = this.holders.at(-1) as SamePiece;
      const take = Math.min(n, p.text.length);
      p.cuts.unshift({ text: p.text.slice(p.text.length - take), findingId });
      p.text = p.text.slice(0, p.text.length - take);
      if (p.text === "") this.holders.pop();
      n -= take;
    }
  }
}

const SKIP_BEFORE_CAPITAL = /[\s"'“‘([*_]/u;
const WORD_PART = /^[\p{L}\p{M}\p{N}]*/u;

/** The word in the output that starts at `pieces[i].text[j]`, read across later pieces. */
function wordAt(pieces: Piece[], i: number, j: number): string {
  let word = "";
  for (let k = i; k < pieces.length; k++) {
    const p = pieces[k] as Piece;
    if (p.type === "del" || p.type === "cap") continue;
    const rest = p.text.slice(k === i ? j : 0);
    const part = (WORD_PART.exec(rest) as RegExpExecArray)[0];
    word += part;
    if (part.length < rest.length) break;
  }
  return word;
}

/** A word such as "eBay" or "iPhone", whose lower-case start is part of its spelling. */
function isMixedCase(word: string): boolean {
  return /^\p{Ll}/u.test(word) && /\p{Lu}/u.test(word.slice(1));
}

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
      if (upper !== ch && !isProtected && !isMixedCase(wordAt(pieces, i, j))) {
        p.text = p.text.slice(0, j) + upper + p.text.slice(j + 1);
      }
      return;
    }
  }
}

function toSegments(pieces: Piece[]): Segment[] {
  const segments: Segment[] = [];
  const add = (type: Segment["type"], text: string, findingId?: string) => {
    if (text === "") return;
    const last = segments.at(-1);
    if (type === "same" || findingId === undefined) {
      if (last?.type === "same") last.text += text;
      else segments.push({ type: "same", text });
    } else if (last && last.type === type && last.findingId === findingId) {
      last.text += text;
    } else {
      segments.push({ type, text, findingId });
    }
  };
  for (const p of pieces) {
    if (p.type === "cap") continue;
    if (p.type === "same") {
      add("same", p.text);
      for (const cut of p.cuts) add("del", cut.text, cut.findingId);
    } else {
      add(p.type, p.text, p.findingId);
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
  const out = new Output();
  let cursor = 0;
  for (let k = 0; k < applied.length; k++) {
    const { id, edit } = applied[k] as Chosen;
    if (edit.start > cursor) out.same(text.slice(cursor, edit.start), cursor);
    let end = edit.end;
    if (edit.replacement === "" && edit.end > edit.start) {
      const bound = applied[k + 1]?.edit.start ?? text.length;
      let r = edit.end;
      while (r < bound && isGap(text[r] as string)) r++;
      const gap = collapseGap(out.ws, out.atStart, text.slice(edit.end, r), r === text.length);
      out.trim(gap.trimLeft, id);
      end += gap.skipRight;
    }
    if (end > edit.start) out.del(text.slice(edit.start, end), id);
    if (edit.replacement) out.ins(edit.replacement, id);
    if (edit.capitalizeNext) out.cap();
    cursor = end;
  }
  if (cursor < text.length) out.same(text.slice(cursor), cursor);
  const { pieces } = out;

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
