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

/** Input range of a segment that came from the input (a kept or a removed one). */
interface InputSeg {
  index: number;
  from: number;
  to: number;
}

function inputSegments(segments: readonly Segment[]): InputSeg[] {
  const out: InputSeg[] = [];
  let pos = 0;
  segments.forEach((s, i) => {
    if (s.type === "ins") return;
    out.push({ index: i, from: pos, to: pos + s.text.length });
    pos += s.text.length;
  });
  return out;
}

/** Index of the first item whose `to` (or `end`) is at least `p`, or past the end. */
function firstReaching<T>(items: readonly T[], p: number, end: (t: T) => number): number {
  let lo = 0;
  let hi = items.length;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    if (end(items[mid] as T) >= p) hi = mid;
    else lo = mid + 1;
  }
  return lo;
}

interface Anchor {
  /** Characters into the segment's text; the segment's length means "after it". */
  offset: number;
  n: number;
  finding: Finding;
}

/**
 * Where each visible finding's marker goes, leaving out `skip` (findings whose marker follows
 * their underlined words instead). An applied finding gets its marker after its own change; any
 * other finding after the last character of its span, or after the change that replaced that
 * character.
 */
function anchorsBySegment(
  r: ApplyResult,
  analysis: Analysis,
  inputSegs: readonly InputSeg[],
  skip: ReadonlySet<string>,
): Map<number, Anchor[]> {
  const segments = r.segments;
  const covered = new Set(r.covered);
  const applied = new Set(r.applied);

  const lastSeg = new Map<string, number>();
  segments.forEach((s, i) => {
    if (s.type !== "same") lastSeg.set(s.findingId, i);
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
    if (covered.has(f.id) || skip.has(f.id)) return;
    const own = applied.has(f.id) ? lastSeg.get(f.id) : undefined;
    if (own !== undefined) {
      add(own, segmentEnd(own), n, f);
      return;
    }
    // First input segment that ends at or after the span, so a span ending on a boundary stays left.
    const seg = inputSegs[firstReaching(inputSegs, f.span.end, (x) => x.to)];
    if (!seg) return;
    const s = segments[seg.index] as Segment;
    if (s.type === "same") {
      add(seg.index, Math.max(0, f.span.end - seg.from), n, f);
    } else {
      const after = s.type === "del" ? (lastSeg.get(s.findingId) ?? seg.index) : seg.index;
      add(after, segmentEnd(after), n, f);
    }
  });

  for (const list of at.values()) list.sort((a, b) => a.offset - b.offset || a.n - b.n);
  return at;
}

/** Words in the input that one or more open findings point at, drawn underlined. */
interface Hit {
  start: number;
  end: number;
  /** Finding ids, in footnote order. */
  ids: string[];
  /** Their markers, drawn after the underlined words. */
  markers: { n: number; finding: Finding }[];
}

/**
 * The spans of open suggestions and flags (not applied, ignored or hidden by a deletion), merged
 * where they overlap so nested findings share one underline. A span that starts or ends inside
 * removed text takes the whole removal, so a <del> is never split in two.
 */
function hitsOf(
  r: ApplyResult,
  analysis: Analysis,
  ignored: ReadonlySet<string>,
  inputSegs: readonly InputSeg[],
): Hit[] {
  const applied = new Set(r.applied);
  const covered = new Set(r.covered);
  const snap = (p: number, side: "start" | "end"): number => {
    const seg = inputSegs[firstReaching(inputSegs, p + (side === "start" ? 1 : 0), (x) => x.to)];
    if (!seg || seg.from >= p || seg.to <= p) return p;
    if ((r.segments[seg.index] as Segment).type !== "del") return p;
    return side === "start" ? seg.from : seg.to;
  };

  const open = analysis.findings
    .map((f, i) => ({ f, n: i + 1 }))
    .filter(
      ({ f }) =>
        f.kind !== "fix" &&
        f.span.end > f.span.start &&
        !applied.has(f.id) &&
        !covered.has(f.id) &&
        !ignored.has(f.id),
    )
    .map(({ f, n }) => ({ f, n, start: snap(f.span.start, "start"), end: snap(f.span.end, "end") }))
    .sort((a, b) => a.start - b.start || a.n - b.n);

  const hits: Hit[] = [];
  for (const o of open) {
    const last = hits[hits.length - 1];
    if (last && o.start < last.end) {
      last.end = Math.max(last.end, o.end);
      last.ids.push(o.f.id);
      last.markers.push({ n: o.n, finding: o.f });
    } else {
      hits.push({
        start: o.start,
        end: o.end,
        ids: [o.f.id],
        markers: [{ n: o.n, finding: o.f }],
      });
    }
  }
  for (const h of hits) {
    const order = h.markers.map((m, i) => ({ m, id: h.ids[i] as string }));
    order.sort((a, b) => a.m.n - b.m.n);
    h.markers = order.map((x) => x.m);
    h.ids = order.map((x) => x.id);
  }
  return hits;
}

type Token =
  | { t: "text"; type: Segment["type"]; text: string; hit: number }
  | { t: "marker"; n: number; finding: Finding; hit: number };

/**
 * The output text. Words that open suggestions and flags point at are underlined. With
 * `showChanges`, removed text is a <del>, added text an <ins>, and every visible finding has a
 * footnote marker linking to its row; markers that land in one place are in number order.
 * Without it, the plain output, still underlined.
 */
export function renderResult(
  result: ApplyResult,
  analysis: Analysis,
  showChanges: boolean,
  ignored: ReadonlySet<string> = new Set(),
): HTMLElement {
  const segments = result.segments;
  const inputSegs = inputSegments(segments);
  const hits = hitsOf(result, analysis, ignored, inputSegs);
  const underlined = new Set(hits.flatMap((h) => h.ids));
  const anchors = showChanges
    ? anchorsBySegment(result, analysis, inputSegs, underlined)
    : new Map<number, Anchor[]>();

  // Which underline a piece of text or a marker belongs to, -1 for none. Text from [a, ...) is in
  // a hit when the hit holds a; added text at point p when start < p <= end (it follows removed
  // text inside the hit); a marker at p only strictly inside.
  const hitAt = (p: number, test: (h: Hit) => boolean): number => {
    const i = firstReaching(hits, p, (h) => h.end);
    const h = hits[i];
    return h && test(h) ? i : -1;
  };
  const textHit = (a: number) => hitAt(a + 1, (h) => h.start <= a);
  const insHit = (p: number) => hitAt(p, (h) => h.start < p);
  const markerHit = (p: number) => hitAt(p + 1, (h) => h.start < p);

  const tokens: Token[] = [];
  let pos = 0;
  segments.forEach((s, i) => {
    const list = anchors.get(i) ?? [];
    if (s.type === "ins") {
      const hit = insHit(pos);
      tokens.push({ t: "text", type: "ins", text: s.text, hit });
      for (const a of list) tokens.push({ t: "marker", n: a.n, finding: a.finding, hit });
      return;
    }
    const from = pos;
    const len = s.text.length;
    pos += len;
    const cuts = new Set([0, len]);
    for (let k = firstReaching(hits, from + 1, (h) => h.end); k < hits.length; k++) {
      const h = hits[k] as Hit;
      if (h.start >= from + len) break;
      if (h.start > from) cuts.add(h.start - from);
      if (h.end < from + len) cuts.add(h.end - from);
    }
    for (const a of list) cuts.add(a.offset);
    const offsets = [...cuts].sort((a, b) => a - b);
    let next = 0;
    offsets.forEach((o, j) => {
      while (next < list.length && (list[next] as Anchor).offset === o) {
        const a = list[next++] as Anchor;
        tokens.push({ t: "marker", n: a.n, finding: a.finding, hit: markerHit(from + o) });
      }
      const until = offsets[j + 1];
      if (until === undefined || (s.type === "del" && !showChanges)) return;
      tokens.push({
        t: "text",
        type: s.type,
        text: s.text.slice(o, until),
        hit: textHit(from + o),
      });
    });
  });

  // Markers of underlined findings go right after their underline's last piece.
  const lastOf = new Map<number, number>();
  tokens.forEach((tok, i) => {
    if (tok.hit !== -1) lastOf.set(tok.hit, i);
  });
  const stream: Token[] = [];
  tokens.forEach((tok, i) => {
    stream.push(tok);
    if (!showChanges || tok.hit === -1 || lastOf.get(tok.hit) !== i) return;
    for (const m of (hits[tok.hit] as Hit).markers) {
      stream.push({ t: "marker", n: m.n, finding: m.finding, hit: -1 });
    }
  });

  const root = el("div", "output");
  let box: HTMLElement = root;
  let current = -1;
  let waiting: { n: number; finding: Finding }[] = [];
  const flush = () => {
    waiting.sort((a, b) => a.n - b.n);
    for (const m of waiting) box.append(marker(m.n, m.finding));
    waiting = [];
  };
  for (const tok of stream) {
    if (tok.hit !== current) {
      flush();
      current = tok.hit;
      if (current === -1) {
        box = root;
      } else {
        box = el("span", "hit");
        box.dataset.ids = (hits[current] as Hit).ids.join(" ");
        root.append(box);
      }
    }
    if (tok.t === "marker") {
      waiting.push(tok);
      continue;
    }
    flush();
    // Without changes shown, added text is plain text like the rest.
    const plain = tok.type === "same" || !showChanges;
    box.append(
      plain
        ? document.createTextNode(tok.text)
        : el(tok.type as "del" | "ins", undefined, tok.text),
    );
  }
  flush();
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

/** One finding inside its rule's block: number, excerpt, its own message if needed, controls. */
function row(
  f: Finding,
  n: number,
  state: RowState,
  view: ViewState,
  blockedBy: number | undefined,
  showChanges: boolean,
  ownMessage: boolean,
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
  const excerpt = f.excerpt.replace(/\s+/g, " ").trim();
  if (excerpt) body.append(el("p", "excerpt", `"${excerpt}"`));
  if (ownMessage) body.append(el("p", "message", f.message));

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
 * The findings list: one group per kind, and in each group one block per rule. A block has the
 * rule name, its message once when every finding shares it, the weak-signal label once, an
 * "Accept all" button when two or more of its suggestions are open, then one item per finding.
 * Blocks run strong first, then by their first number. Buttons carry data-action plus data-id
 * and data-option (or data-rule) for one delegated click handler. Covered findings are left out.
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
    const byRule = new Map<string, Finding[]>();
    for (const f of view.analysis.findings) {
      if (f.kind !== kind || covered.has(f.id)) continue;
      const list = byRule.get(f.ruleId) ?? [];
      list.push(f);
      byRule.set(f.ruleId, list);
    }
    if (byRule.size === 0) continue;
    const weak = (fs: Finding[]) => Number(fs.some((f) => f.signal === "weak"));
    const first = (fs: Finding[]) => num((fs[0] as Finding).id);
    const blocks = [...byRule.values()].sort((a, b) => weak(a) - weak(b) || first(a) - first(b));

    const section = el("section", "group");
    const heading = el("h3");
    const hash = decor("### ");
    hash.className = "hash";
    heading.append(hash, STRINGS.groups[kind]);
    heading.id = `group-${kind}`;
    section.setAttribute("aria-labelledby", heading.id);
    const list = el("ul", "rows");
    list.setAttribute("role", "list");

    for (const findings of blocks) {
      const f0 = findings[0] as Finding;
      const block = el("li", "rule-block");
      block.dataset.rule = f0.ruleId;
      const head = el("div", "block-head");
      const title = el("p", "title");
      const link = el("a", "rule", ruleName(f0.ruleId));
      link.href = `${RULES_PATH}${f0.ruleId}/`;
      title.append(link);
      if (weak(findings)) title.append(" ", el("span", "weak", STRINGS.weak));
      head.append(title);
      const shared = findings.every((f) => f.message === f0.message);
      if (shared) head.append(el("p", "message", f0.message));

      const states = findings.map((f) => rowState(f, view, applied, blocked));
      const open = findings.filter((f, i) => f.kind === "suggestion" && states[i] === "pending");
      if (open.length >= 2) {
        const all = el("button", "accept-rule");
        all.type = "button";
        all.dataset.action = "accept-rule";
        all.dataset.rule = f0.ruleId;
        all.append(
          decor("[ "),
          STRINGS.acceptRule(open.length),
          srOnly(STRINGS.acceptRuleName(ruleName(f0.ruleId))),
          decor(" ]"),
        );
        const actions = el("div", "actions");
        actions.append(all);
        head.append(actions);
      }
      block.append(head);

      const items = el("ul", "items");
      items.setAttribute("role", "list");
      findings.forEach((f, i) => {
        const by = blockedBy.get(f.id);
        const n = num(f.id);
        const state = states[i] as RowState;
        items.append(
          row(f, n, state, view, by === undefined ? undefined : num(by), showChanges, !shared),
        );
      });
      block.append(items);
      list.append(block);
    }
    section.append(heading, list);
    root.append(section);
  }
  return root;
}
