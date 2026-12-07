import type { ApplyResult, Finding, FindingKind } from "../core/index.ts";
import type { ViewState } from "./state.ts";
import { ignore, toggle } from "./state.ts";

/**
 * The workspace's logic without the DOM: which rows the findings pane lists, what each filter
 * counts, how the selection moves, what a key press means and what an action does. main.ts wires
 * these to the page; tests/web-workspace.test.ts checks them.
 */

export type RowState = "applied" | "reverted" | "accepted" | "blocked" | "pending" | "ignored";

export interface Row {
  finding: Finding;
  state: RowState;
  /** For a blocked suggestion: the finding whose edit won the overlap. */
  blockedBy?: string;
}

export function rowState(
  f: Finding,
  view: ViewState,
  applied: ReadonlySet<string>,
  blocked: ReadonlySet<string>,
): RowState {
  if (view.ignored.has(f.id)) return "ignored";
  if (applied.has(f.id)) return f.kind === "fix" ? "applied" : "accepted";
  if (blocked.has(f.id)) return "blocked";
  if (f.kind === "fix") return "reverted";
  return "pending";
}

/** One row per finding, in text order. Findings hidden inside a deletion are left out. */
export function rowsOf(view: ViewState, r: ApplyResult): Row[] {
  const covered = new Set(r.covered);
  const applied = new Set(r.applied);
  const blockedBy = new Map(r.blocked.map((b) => [b.findingId, b.by]));
  const blocked = new Set(blockedBy.keys());
  const rows: Row[] = [];
  for (const f of view.analysis.findings) {
    if (covered.has(f.id)) continue;
    const row: Row = { finding: f, state: rowState(f, view, applied, blocked) };
    const by = blockedBy.get(f.id);
    if (by !== undefined) row.blockedBy = by;
    rows.push(row);
  }
  return rows;
}

export type Filter = "all" | FindingKind;
export const FILTERS: readonly Filter[] = ["all", "fix", "suggestion", "flag"];

export function filterRows(rows: readonly Row[], filter: Filter): Row[] {
  return filter === "all" ? [...rows] : rows.filter((r) => r.finding.kind === filter);
}

/** How many rows each filter tab shows. Ignored rows are listed, so they count. */
export function filterCounts(rows: readonly Row[]): Record<Filter, number> {
  const c: Record<Filter, number> = { all: rows.length, fix: 0, suggestion: 0, flag: 0 };
  for (const r of rows) c[r.finding.kind]++;
  return c;
}

/** The selection after the list changed: the same finding if it is still listed, else the first. */
export function keepSelection(ids: readonly string[], current: string | null): string | null {
  if (current !== null && ids.includes(current)) return current;
  return ids[0] ?? null;
}

/**
 * Moves the selection by `delta` rows and stops at either end. From nothing selected (or a finding
 * the list no longer shows), a step down lands on the first row and a step up on the last.
 */
export function moveSelection(
  ids: readonly string[],
  current: string | null,
  delta: number,
): string | null {
  if (ids.length === 0) return null;
  const at = current === null ? -1 : ids.indexOf(current);
  if (at === -1) return (delta >= 0 ? ids[0] : ids[ids.length - 1]) ?? null;
  const next = Math.min(ids.length - 1, Math.max(0, at + delta));
  return ids[next] ?? null;
}

/* ---- Actions --------------------------------------------------------------------------- */

export type Action =
  | { type: "choose"; index: number; label: string; pressed: boolean }
  | { type: "undo"; redo: boolean }
  | { type: "ignore" };

/**
 * What can be done to a row, in the order the buttons appear. Suggestions offer every option
 * (the chosen one pressed), then Undo once one is chosen, then Ignore. A fix offers Undo, or Redo
 * once undone. A flag offers Ignore. An ignored row offers Undo, which brings it back.
 */
export function actionsFor(row: Row, view: ViewState): Action[] {
  const f = row.finding;
  if (row.state === "ignored") return [{ type: "undo", redo: false }];
  if (f.kind === "fix") return [{ type: "undo", redo: row.state === "reverted" }];
  if (f.kind === "flag") return [{ type: "ignore" }];
  const chosen = view.choices.get(f.id);
  const out: Action[] = f.options.map((o, index) => ({
    type: "choose",
    index,
    label: o.label,
    pressed: chosen === index,
  }));
  if (chosen !== undefined) out.push({ type: "undo", redo: false });
  out.push({ type: "ignore" });
  return out;
}

/** The new state after an action. Undo on an ignored row brings it back. */
export function applyAction(view: ViewState, row: Row, action: Action): ViewState {
  const id = row.finding.id;
  if (action.type === "choose") return toggle(view, id, action.index);
  if (action.type === "ignore") return ignore(view, id);
  return row.state === "ignored" ? ignore(view, id) : toggle(view, id);
}

/* ---- Keys ------------------------------------------------------------------------------ */

export type Shortcut =
  | { type: "move"; delta: number }
  | { type: "option"; index: number }
  | { type: "ignore" }
  | { type: "undo" }
  | { type: "edit" }
  | { type: "copy" }
  | { type: "keys" };

export interface KeyInput {
  key: string;
  code: string;
  ctrlKey: boolean;
  metaKey: boolean;
  altKey: boolean;
  isComposing: boolean;
  /** The event target takes typing: an input, textarea, select or contenteditable element. */
  editable: boolean;
}

const LETTERS: Record<string, Shortcut> = {
  j: { type: "move", delta: 1 },
  k: { type: "move", delta: -1 },
  "1": { type: "option", index: 0 },
  "2": { type: "option", index: 1 },
  "3": { type: "option", index: 2 },
  a: { type: "option", index: 0 },
  i: { type: "ignore" },
  u: { type: "undo" },
  e: { type: "edit" },
  c: { type: "copy" },
};

/**
 * The shortcut a key press stands for, or null. Nothing is a shortcut while Ctrl, Cmd or Alt is
 * held, during IME composition, or while typing in a field. Letters and digits are read from
 * `key`; when that is not a Latin letter or digit (a Cyrillic layout, digits behind Shift on
 * AZERTY), from the physical key in `code`. "?" is read from `key` only.
 */
export function shortcutOf(e: KeyInput): Shortcut | null {
  if (e.ctrlKey || e.metaKey || e.altKey || e.isComposing || e.editable) return null;
  if (e.key === "?") return { type: "keys" };
  if (e.key === "ArrowDown") return { type: "move", delta: 1 };
  if (e.key === "ArrowUp") return { type: "move", delta: -1 };
  let ch = e.key.length === 1 ? e.key.toLowerCase() : "";
  if (!/^[a-z0-9]$/.test(ch)) {
    const m = /^(?:Key([A-Z])|Digit([0-9]))$/.exec(e.code);
    ch = m ? (m[1]?.toLowerCase() ?? m[2] ?? "") : "";
  }
  return LETTERS[ch] ?? null;
}

/** The action a shortcut stands for on a row, or null when the row has no such action. */
export function actionForShortcut(shortcut: Shortcut, row: Row, view: ViewState): Action | null {
  const actions = actionsFor(row, view);
  if (shortcut.type === "option") {
    return actions.find((a) => a.type === "choose" && a.index === shortcut.index) ?? null;
  }
  if (shortcut.type === "undo") return actions.find((a) => a.type === "undo") ?? null;
  if (shortcut.type === "ignore") {
    // On an ignored row, i takes the ignore back, the same as u.
    return (
      actions.find((a) => a.type === "ignore" || (row.state === "ignored" && a.type === "undo")) ??
      null
    );
  }
  return null;
}

/** The words a finding matched, on one line. */
export function excerptOf(f: Finding): string {
  return f.excerpt.replace(/\s+/g, " ").trim();
}
