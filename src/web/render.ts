import type { Analysis, ApplyResult, Finding, Segment } from "../core/index.ts";
import { rules } from "../rules/index.ts";
import type { ViewState } from "./state.ts";
import { STRINGS } from "./strings.ts";
import type { Action, Row } from "./workspace.ts";
import { actionsFor, excerptOf } from "./workspace.ts";

/**
 * DOM builders for the text pane, the findings rows, the details of the selected finding and the
 * phone bar. Everything is made with createElement and textContent: user text never goes through
 * an HTML parser.
 */

const RULES_PATH = "/Humanizer/rules/";
const ruleNames = new Map(rules.map((r) => [r.id, r.name]));
export const ruleName = (id: string) => ruleNames.get(id) ?? id;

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

/** Text only screen readers get. */
function srOnly(text: string): HTMLSpanElement {
  return el("span", "sr-only", text);
}

/** A key hint inside a button, "[ 1 is ]": seen, not read, since the button has the shortcut. */
function kbd(key: string): HTMLElement {
  const k = el("kbd", undefined, key);
  k.setAttribute("aria-hidden", "true");
  return k;
}

/* ---- Text pane ------------------------------------------------------------------------- */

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

/** Words in the input that one or more open findings point at. */
interface Hit {
  start: number;
  end: number;
  /** Finding ids, in text order. */
  ids: string[];
  /** "suggestion" when any of them has an edit to offer; else they are all flags. */
  kind: "suggestion" | "flag";
}

/** Grows a position inside removed text to the whole removal, so a <del> is never split. */
function snapper(r: ApplyResult, inputSegs: readonly InputSeg[]) {
  return (p: number, side: "start" | "end"): number => {
    const seg = inputSegs[firstReaching(inputSegs, p + (side === "start" ? 1 : 0), (x) => x.to)];
    if (!seg || seg.from >= p || seg.to <= p) return p;
    if ((r.segments[seg.index] as Segment).type !== "del") return p;
    return side === "start" ? seg.from : seg.to;
  };
}

/**
 * The spans of open suggestions and flags (not applied, ignored or hidden by a deletion), merged
 * where they overlap so nested findings share one highlight.
 */
function hitsOf(
  r: ApplyResult,
  analysis: Analysis,
  ignored: ReadonlySet<string>,
  inputSegs: readonly InputSeg[],
): Hit[] {
  const applied = new Set(r.applied);
  const covered = new Set(r.covered);
  const snap = snapper(r, inputSegs);
  const open = analysis.findings
    .filter(
      (f) =>
        f.kind !== "fix" &&
        f.span.end > f.span.start &&
        !applied.has(f.id) &&
        !covered.has(f.id) &&
        !ignored.has(f.id),
    )
    .map((f) => ({ f, start: snap(f.span.start, "start"), end: snap(f.span.end, "end") }))
    .sort((a, b) => a.start - b.start);

  const hits: Hit[] = [];
  for (const o of open) {
    const last = hits[hits.length - 1];
    const kind = o.f.kind === "suggestion" ? "suggestion" : "flag";
    if (last && o.start < last.end) {
      last.end = Math.max(last.end, o.end);
      last.ids.push(o.f.id);
      if (kind === "suggestion") last.kind = "suggestion";
    } else {
      hits.push({ start: o.start, end: o.end, ids: [o.f.id], kind });
    }
  }
  return hits;
}

export interface TextOptions {
  /** Show every removal and addition, not only the selected finding's. */
  showChanges: boolean;
  ignored: ReadonlySet<string>;
  /** The selected finding: its change is shown and it gets the accent tint. */
  selected: string | null;
}

type Piece =
  | { t: "text"; type: Segment["type"]; text: string; id: string | null; group: string }
  | { t: "anchor"; group: string };

/**
 * The text as it reads after the chosen edits. Changed words are <ins> elements; removed words are
 * left out, except the selected finding's (and all of them with `showChanges`), which are <del>
 * elements. The words of open suggestions and flags are <mark> elements with their finding ids in
 * data-ids. The selected finding's words carry the class "sel"; a selected finding with no words
 * of its own gets an empty "anchor" span at its place, so there is always something to scroll to.
 */
export function renderText(
  result: ApplyResult,
  analysis: Analysis,
  opts: TextOptions,
): HTMLElement {
  const segments = result.segments;
  const inputSegs = inputSegments(segments);
  const hits = hitsOf(result, analysis, opts.ignored, inputSegs);
  const applied = new Set(result.applied);
  const covered = new Set(result.covered);
  const sel = opts.selected;
  const selFinding =
    sel === null || covered.has(sel) ? undefined : analysis.findings.find((f) => f.id === sel);

  // Where the selection tint goes when the selected finding has neither its own change nor a
  // highlight: an undone fix, an ignored finding, a blocked one inside another's change.
  let selRange: { start: number; end: number } | null = null;
  let anchorAt = -1;
  if (selFinding && !applied.has(selFinding.id)) {
    const inHit = hits.some((h) => h.ids.includes(selFinding.id));
    if (!inHit) {
      const snap = snapper(result, inputSegs);
      const start = snap(selFinding.span.start, "start");
      const end = snap(selFinding.span.end, "end");
      if (end > start) selRange = { start, end };
      else anchorAt = selFinding.span.start;
    }
  }

  // Which highlight a piece belongs to, -1 for none. Text from [a, ...) is in a hit when the hit
  // holds a; added text at point p when start < p <= end (it follows removed text inside it).
  const hitAt = (p: number, test: (h: Hit) => boolean): number => {
    const i = firstReaching(hits, p, (h) => h.end);
    const h = hits[i];
    return h && test(h) ? i : -1;
  };
  const textHit = (a: number) => hitAt(a + 1, (h) => h.start <= a);
  const insHit = (p: number) => hitAt(p, (h) => h.start < p);
  const inSel = (a: number) => selRange !== null && a >= selRange.start && a < selRange.end;
  const insInSel = (p: number) => selRange !== null && p > selRange.start && p <= selRange.end;
  const groupOf = (hit: number, selected: boolean) =>
    hit >= 0 ? `h${hit}` : selected ? "sel" : "";

  const pieces: Piece[] = [];
  let pos = 0;
  segments.forEach((s) => {
    if (s.type === "ins") {
      pieces.push({
        t: "text",
        type: "ins",
        text: s.text,
        id: s.findingId,
        group: groupOf(insHit(pos), insInSel(pos)),
      });
      return;
    }
    const from = pos;
    const len = s.text.length;
    pos += len;
    const id = s.type === "del" ? s.findingId : null;
    const visible = s.type === "same" || opts.showChanges || id === sel;
    const cuts = new Set([0, len]);
    for (let k = firstReaching(hits, from + 1, (h) => h.end); k < hits.length; k++) {
      const h = hits[k] as Hit;
      if (h.start >= from + len) break;
      if (h.start > from) cuts.add(h.start - from);
      if (h.end < from + len) cuts.add(h.end - from);
    }
    for (const p of [selRange?.start, selRange?.end, anchorAt]) {
      if (p !== undefined && p > from && p < from + len) cuts.add(p - from);
    }
    const offsets = [...cuts].sort((a, b) => a - b);
    offsets.forEach((o, j) => {
      if (from + o === anchorAt) {
        pieces.push({ t: "anchor", group: groupOf(textHit(anchorAt), false) });
        anchorAt = -1;
      }
      const until = offsets[j + 1];
      if (until === undefined || !visible) return;
      pieces.push({
        t: "text",
        type: s.type,
        text: s.text.slice(o, until),
        id,
        group: groupOf(textHit(from + o), inSel(from + o)),
      });
    });
  });
  if (anchorAt !== -1) pieces.push({ t: "anchor", group: "" });

  const root = el("div", "output");
  let box: HTMLElement = root;
  let current = "";
  for (const p of pieces) {
    if (p.group !== current) {
      current = p.group;
      if (current === "") {
        box = root;
      } else if (current === "sel") {
        box = el("span", "sel");
        box.dataset.ids = sel ?? "";
        root.append(box);
      } else {
        const h = hits[Number(current.slice(1))] as Hit;
        box = el("mark", `hit hit-${h.kind}`);
        if (sel !== null && h.ids.includes(sel)) box.classList.add("sel");
        box.dataset.ids = h.ids.join(" ");
        root.append(box);
      }
    }
    if (p.t === "anchor") {
      const a = el("span", "anchor");
      a.setAttribute("aria-hidden", "true");
      box.append(a);
      continue;
    }
    if (p.type === "same") {
      box.append(document.createTextNode(p.text));
      continue;
    }
    const mine = p.id !== null && p.id === sel;
    // Without changes shown, added words are marked as changed but read like the rest.
    const node = el(p.type as "del" | "ins", undefined, p.text);
    if (p.type === "ins" && !opts.showChanges && !mine) node.className = "chg";
    if (mine) node.classList.add("sel");
    if (p.id !== null) node.dataset.ids = p.id;
    box.append(node);
  }
  return root;
}

/* ---- Findings rows ---------------------------------------------------------------------- */

export function tagOf(row: Row): string {
  if (row.state === "pending" && row.finding.kind === "flag") return STRINGS.flagTag;
  return STRINGS.tags[row.state];
}

/** What a row shows of its finding: the matched words in quotes, or the rule name. */
function quoted(f: Finding): string {
  const words = excerptOf(f);
  return words ? `"${words}"` : ruleName(f.ruleId);
}

/**
 * The listbox options, one line each: tag, matched words, rule name. They never grow, so nothing
 * moves under the pointer. Each option carries its finding id in data-id.
 */
export function renderRows(rows: readonly Row[], selected: string | null): DocumentFragment {
  const out = document.createDocumentFragment();
  rows.forEach((row, i) => {
    const f = row.finding;
    const li = el("div", "row");
    li.id = `opt-${i}`;
    li.setAttribute("role", "option");
    const on = f.id === selected;
    li.setAttribute("aria-selected", String(on));
    li.tabIndex = on ? 0 : -1;
    li.dataset.id = f.id;
    li.dataset.state = row.state;
    li.dataset.kind = f.kind;
    const ptr = el("span", "ptr", ">");
    ptr.setAttribute("aria-hidden", "true");
    li.append(
      ptr,
      el("span", "tag", tagOf(row)),
      el("span", "words", quoted(f)),
      el("span", "rule", excerptOf(f) ? ruleName(f.ruleId) : ""),
    );
    out.append(li);
  });
  return out;
}

/* ---- Details ----------------------------------------------------------------------------- */

const UNDO_KEY = "u";
const IGNORE_KEY = "i";

/** A details button. data-key names it, so focus can find the same button after a redraw. */
function actionButton(action: Action, findingId: string): HTMLButtonElement {
  const b = el("button", "br");
  b.type = "button";
  b.dataset.id = findingId;
  b.dataset.action = action.type;
  if (action.type === "choose") {
    b.dataset.option = String(action.index);
    b.dataset.key = `choose-${action.index}`;
    b.setAttribute("aria-pressed", String(action.pressed));
    // Keys 1 to 3 pick an option; later options are buttons only.
    if (action.index < 3) {
      b.append(kbd(String(action.index + 1)));
      b.setAttribute("aria-keyshortcuts", String(action.index + 1));
    }
    b.append(srOnly(STRINGS.acceptPrefix), action.label);
  } else if (action.type === "undo") {
    b.dataset.key = "undo";
    b.setAttribute("aria-keyshortcuts", UNDO_KEY);
    b.append(kbd(UNDO_KEY), action.redo ? STRINGS.redo : STRINGS.undo);
  } else {
    b.dataset.key = "ignore";
    b.setAttribute("aria-keyshortcuts", IGNORE_KEY);
    b.append(kbd(IGNORE_KEY), STRINGS.ignore);
  }
  return b;
}

/**
 * The selected finding in full: rule name linked to its page, the weak-signal label, the message,
 * what has happened to it, and its actions. The same content fills the findings pane's details
 * area and the phone bar.
 */
export function renderDetails(row: Row, view: ViewState, rows: readonly Row[]): DocumentFragment {
  const f = row.finding;
  const out = document.createDocumentFragment();

  const head = el("p", "detail-rule");
  const link = el("a", undefined, ruleName(f.ruleId));
  link.href = `${RULES_PATH}${f.ruleId}/`;
  head.append(link);
  if (f.signal === "weak") head.append(" ", el("span", "weak", STRINGS.weak));
  out.append(head, el("p", "detail-message", f.message));

  if (row.state === "accepted" || row.state === "blocked") {
    const chosen = view.choices.get(f.id);
    const label = chosen === undefined ? "" : (f.options[chosen]?.label ?? "");
    out.append(el("p", "detail-status", `${STRINGS.acceptedPrefix}${label}`));
  }
  if (row.state === "ignored") out.append(el("p", "detail-status", STRINGS.ignored));
  if (row.state === "reverted") out.append(el("p", "detail-status", STRINGS.undone));
  if (row.state === "blocked" && row.blockedBy !== undefined) {
    const by = rows.find((r) => r.finding.id === row.blockedBy);
    if (by) {
      const p = el("p", "detail-status");
      const words = excerptOf(by.finding) || ruleName(by.finding.ruleId);
      const go = el("button", "inline", `"${words}"`);
      go.type = "button";
      go.dataset.action = "select";
      go.dataset.id = by.finding.id;
      go.dataset.key = "conflict";
      go.setAttribute("aria-label", STRINGS.conflictLink(words));
      p.append(STRINGS.conflictBefore, go, STRINGS.conflictAfter);
      out.append(p);
    }
  }
  if (f.signal === "weak") out.append(el("p", "detail-note", STRINGS.weakNote));

  const actions = el("div", "detail-actions");
  for (const a of actionsFor(row, view)) actions.append(actionButton(a, f.id));
  out.append(actions);
  return out;
}

/** The phone bar's line: tag and matched words. */
export function renderBarInfo(row: Row): DocumentFragment {
  const out = document.createDocumentFragment();
  out.append(el("span", "tag", tagOf(row)), " ", el("span", "words", quoted(row.finding)));
  return out;
}
