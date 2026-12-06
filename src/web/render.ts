import type { Analysis, ApplyResult, Finding, FindingKind, Segment } from "../core/index.ts";
import { rules } from "../rules/index.ts";
import type { ViewState } from "./state.ts";
import { numberFindings } from "./state.ts";
import { STRINGS } from "./strings.ts";

/**
 * DOM builders for the result and the findings list. Everything is made with createElement and
 * textContent: user text never goes through an HTML parser.
 */

const RULES_PATH = "/Humanizer/rules/";
const ruleNames = new Map(rules.map((r) => [r.id, r.name]));
const ruleName = (id: string) => ruleNames.get(id) ?? id;

function el<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  className?: string,
  text?: string,
): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

/** Decoration screen readers skip, such as the brackets drawn around a button label. */
function decor(text: string): HTMLSpanElement {
  const span = el("span", undefined, text);
  span.setAttribute("aria-hidden", "true");
  return span;
}

/** Text only screen readers get. */
function srOnly(text: string): HTMLSpanElement {
  return el("span", "sr-only", text);
}

function marker(n: number, f: Finding): HTMLAnchorElement {
  const a = el("a", "ref", `[${n}]`);
  a.id = `ref-${n}`;
  a.href = `#finding-${n}`;
  a.dataset.id = f.id;
  a.setAttribute("aria-label", STRINGS.marker(n, ruleName(f.ruleId)));
  return a;
}

interface Anchor {
  /** Characters into the segment's text; the segment's length means "after it". */
  offset: number;
  n: number;
  finding: Finding;
}

/**
 * Where each visible finding's marker goes. An applied finding gets its marker after its own
 * change; any other finding after the last character of its span, or after the change that
 * replaced that character.
 */
function anchorsBySegment(r: ApplyResult, analysis: Analysis): Map<number, Anchor[]> {
  const segments = r.segments;
  const covered = new Set(r.covered);
  const applied = new Set(r.applied);

  // Input range of every segment that came from the input, and each finding's last segment.
  const inputSegs: { index: number; from: number; to: number }[] = [];
  const lastSeg = new Map<string, number>();
  let pos = 0;
  segments.forEach((s, i) => {
    if (s.type !== "same") lastSeg.set(s.findingId, i);
    if (s.type === "ins") return;
    inputSegs.push({ index: i, from: pos, to: pos + s.text.length });
    pos += s.text.length;
  });

  const segmentEnd = (i: number) => (segments[i] as Segment).text.length;
  const at = new Map<number, Anchor[]>();
  const add = (index: number, offset: number, n: number, finding: Finding) => {
    const list = at.get(index) ?? [];
    list.push({ offset, n, finding });
    at.set(index, list);
  };

  analysis.findings.forEach((f, i) => {
    const n = i + 1;
    if (covered.has(f.id)) return;
    const own = applied.has(f.id) ? lastSeg.get(f.id) : undefined;
    if (own !== undefined) {
      add(own, segmentEnd(own), n, f);
      return;
    }
    const e = f.span.end;
    // First input segment that ends at or after e, so a span ending on a boundary stays left.
    let lo = 0;
    let hi = inputSegs.length;
    while (lo < hi) {
      const mid = (lo + hi) >>> 1;
      if ((inputSegs[mid] as { to: number }).to >= e) hi = mid;
      else lo = mid + 1;
    }
    const seg = inputSegs[lo];
    if (!seg) return;
    const s = segments[seg.index] as Segment;
    if (s.type === "same") {
      add(seg.index, Math.max(0, e - seg.from), n, f);
    } else {
      const after = s.type === "del" ? (lastSeg.get(s.findingId) ?? seg.index) : seg.index;
      add(after, segmentEnd(after), n, f);
    }
  });

  for (const list of at.values()) list.sort((a, b) => a.offset - b.offset || a.n - b.n);
  return at;
}

/**
 * The output text. With `showChanges`, removed text is a <del>, added text an <ins>, and every
 * visible finding has a footnote marker linking to its row. Without it, the plain output.
 */
export function renderResult(
  result: ApplyResult,
  analysis: Analysis,
  showChanges: boolean,
): HTMLElement {
  const root = el("div", "output");
  if (!showChanges) {
    root.textContent = result.text;
    return root;
  }
  const anchors = anchorsBySegment(result, analysis);
  result.segments.forEach((s, i) => {
    const list = anchors.get(i) ?? [];
    if (s.type === "same") {
      let from = 0;
      for (const a of list) {
        if (a.offset > from) root.append(s.text.slice(from, a.offset));
        from = Math.max(from, a.offset);
        root.append(marker(a.n, a.finding));
      }
      if (from < s.text.length) root.append(s.text.slice(from));
      return;
    }
    root.append(el(s.type, undefined, s.text));
    for (const a of list) root.append(marker(a.n, a.finding));
  });
  return root;
}

type RowState = "applied" | "reverted" | "accepted" | "blocked" | "pending" | "ignored";

function button(
  action: "choose" | "toggle" | "ignore",
  findingId: string,
  parts: (string | HTMLElement)[],
  option?: number,
): HTMLButtonElement {
  const b = el("button");
  b.type = "button";
  b.dataset.action = action;
  b.dataset.id = findingId;
  if (option !== undefined) b.dataset.option = String(option);
  b.append(decor("[ "), ...parts, decor(" ]"));
  return b;
}

function row(
  f: Finding,
  n: number,
  state: RowState,
  view: ViewState,
  blockedBy: number | undefined,
  showChanges: boolean,
): HTMLLIElement {
  const li = el("li", "finding");
  li.id = `finding-${n}`;
  li.tabIndex = -1;
  li.dataset.id = f.id;
  li.dataset.kind = f.kind;
  li.dataset.state = state;

  if (showChanges) {
    const num = el("a", "num", `[${n}]`);
    num.href = `#ref-${n}`;
    num.setAttribute("aria-label", STRINGS.backToText(n));
    li.append(num);
  } else {
    li.append(el("span", "num", `[${n}]`));
  }

  const body = el("div", "body");
  const title = el("p", "title");
  const link = el("a", "rule", ruleName(f.ruleId));
  link.href = `${RULES_PATH}${f.ruleId}/`;
  title.append(link);
  if (f.signal === "weak") {
    const weak = el("span", "weak", STRINGS.weak);
    weak.title = STRINGS.weakTitle;
    title.append(" ", weak);
  }
  body.append(title, el("p", "message", f.message));
  const excerpt = f.excerpt.replace(/\s+/g, " ").trim();
  if (excerpt) body.append(el("p", "excerpt", `"${excerpt}"`));

  const chosen = view.choices.get(f.id);
  if (
    f.kind === "suggestion" &&
    chosen !== undefined &&
    (state === "accepted" || state === "blocked")
  ) {
    body.append(el("p", "status", `${STRINGS.acceptedPrefix}${f.options[chosen]?.label ?? ""}`));
  }
  if (state === "ignored") body.append(el("p", "status", STRINGS.ignored));
  if (state === "blocked" && blockedBy !== undefined) {
    const p = el("p", "conflict");
    const to = el("a", undefined, `[${blockedBy}]`);
    to.href = `#finding-${blockedBy}`;
    to.setAttribute("aria-label", STRINGS.conflictLink(blockedBy));
    p.append(STRINGS.conflictBefore, to, STRINGS.conflictAfter);
    body.append(p);
  }

  const actions = el("div", "actions");
  const named = (label: string) => [label, srOnly(STRINGS.findingSuffix(n))];
  if (state === "pending" && f.kind === "suggestion") {
    f.options.forEach((o, i) => {
      const parts = [srOnly(STRINGS.acceptPrefix), o.label, srOnly(STRINGS.forFinding(n))];
      actions.append(button("choose", f.id, parts, i));
    });
    actions.append(button("ignore", f.id, named(STRINGS.ignore)));
  } else if (state === "pending") {
    actions.append(button("ignore", f.id, named(STRINGS.ignore)));
  } else if (state === "ignored") {
    actions.append(button("ignore", f.id, named(STRINGS.undo)));
  } else if (state === "reverted") {
    actions.append(button("toggle", f.id, named(STRINGS.redo)));
  } else {
    actions.append(button("toggle", f.id, named(STRINGS.undo)));
  }
  body.append(actions);
  li.append(body);
  return li;
}

function rowState(
  f: Finding,
  view: ViewState,
  applied: Set<string>,
  blocked: Set<string>,
): RowState {
  if (view.ignored.has(f.id)) return "ignored";
  if (applied.has(f.id)) return f.kind === "fix" ? "applied" : "accepted";
  if (blocked.has(f.id)) return "blocked";
  if (f.kind === "fix") return "reverted";
  return "pending";
}

const KINDS: FindingKind[] = ["fix", "suggestion", "flag"];

/**
 * The findings list: one group per kind, strong findings first, each row with its number, rule,
 * message, excerpt and controls. Buttons carry data-action, data-id and data-option for one
 * delegated click handler. Covered findings are left out.
 */
export function renderFindings(
  view: ViewState,
  result: ApplyResult,
  showChanges: boolean,
): HTMLElement {
  const root = el("div", "groups");
  const numbers = numberFindings(view.analysis);
  const covered = new Set(result.covered);
  const applied = new Set(result.applied);
  const blockedBy = new Map(result.blocked.map((b) => [b.findingId, b.by]));
  const blocked = new Set(blockedBy.keys());
  const num = (id: string) => numbers.get(id) as number;

  for (const kind of KINDS) {
    const findings = view.analysis.findings
      .filter((f) => f.kind === kind && !covered.has(f.id))
      .sort(
        (a, b) =>
          Number(a.signal === "weak") - Number(b.signal === "weak") || num(a.id) - num(b.id),
      );
    if (findings.length === 0) continue;

    const section = el("section", "group");
    const heading = el("h3");
    const hash = decor("### ");
    hash.className = "hash";
    heading.append(hash, STRINGS.groups[kind]);
    heading.id = `group-${kind}`;
    section.setAttribute("aria-labelledby", heading.id);
    const list = el("ul", "rows");
    list.setAttribute("role", "list");
    for (const f of findings) {
      const by = blockedBy.get(f.id);
      const state = rowState(f, view, applied, blocked);
      list.append(
        row(f, num(f.id), state, view, by === undefined ? undefined : num(by), showChanges),
      );
    }
    section.append(heading, list);
    root.append(section);
  }
  return root;
}
