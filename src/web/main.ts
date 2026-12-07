import "./styles.css";
import "./theme.ts";
import type { ApplyResult } from "../core/index.ts";
import type { CopyTexts } from "./prompt.ts";
import { copyTexts } from "./prompt.ts";
import { renderBarInfo, renderDetails, renderRows, renderText, tagOf } from "./render.ts";
import { SAMPLE } from "./sample.ts";
import type { KeptKeys, ViewState } from "./state.ts";
import {
  acceptAllSuggestions,
  counts,
  ignoreKey,
  keptKeys,
  pendingSuggestions,
  recheck,
  result,
} from "./state.ts";
import { STRINGS } from "./strings.ts";
import type { Action, Filter, Row, RowState, Shortcut } from "./workspace.ts";
import {
  actionForShortcut,
  actionsFor,
  applyAction,
  excerptOf,
  FILTERS,
  filterCounts,
  filterRows,
  keepSelection,
  moveSelection,
  rowsOf,
  shortcutOf,
} from "./workspace.ts";

/** Inputs longer than this show "Checking..." and are analysed after the next paint. */
const LARGE_INPUT = 20_000;
const COPIED_MS = 2000;
/** Where the workspace fills the window. Below it the page flows and the phone bar takes over. */
const oneScreen = window.matchMedia("(min-width: 900px) and (min-height: 500px)");

function byId<T extends HTMLElement>(id: string): T {
  const node = document.getElementById(id);
  if (!node) throw new Error(`The page has no element #${id}.`);
  return node as T;
}

const ui = {
  header: document.querySelector<HTMLElement>(".site-header"),
  footer: document.querySelector<HTMLElement>(".site-footer"),
  skip: document.querySelector<HTMLElement>(".skip"),
  tool: byId<HTMLElement>("tool"),
  textPane: byId<HTMLElement>("text-pane"),
  textBody: byId<HTMLElement>("text-body"),
  tabEdit: byId<HTMLButtonElement>("tab-edit"),
  tabReview: byId<HTMLButtonElement>("tab-review"),
  loadExample: byId<HTMLButtonElement>("load-example"),
  clear: byId<HTMLButtonElement>("clear"),
  changes: byId<HTMLButtonElement>("toggle-changes"),
  input: byId<HTMLTextAreaElement>("input"),
  inputHint: byId<HTMLElement>("input-hint"),
  output: byId<HTMLDivElement>("output"),
  findings: byId<HTMLElement>("findings"),
  position: byId<HTMLElement>("position"),
  sheetClose: byId<HTMLButtonElement>("sheet-close"),
  filters: byId<HTMLElement>("filters"),
  stateEmpty: byId<HTMLElement>("state-empty"),
  stateChecking: byId<HTMLElement>("state-checking"),
  stateError: byId<HTMLElement>("state-error"),
  errorMessage: byId<HTMLElement>("error-message"),
  stateClean: byId<HTMLElement>("state-clean"),
  stateEditing: byId<HTMLElement>("state-editing"),
  stateFiltered: byId<HTMLElement>("state-filtered"),
  rows: byId<HTMLElement>("rows"),
  details: byId<HTMLElement>("details"),
  statusbar: byId<HTMLElement>("statusbar"),
  summary: byId<HTMLElement>("summary"),
  copyResult: byId<HTMLButtonElement>("copy-result"),
  acceptAll: byId<HTMLButtonElement>("accept-all"),
  copyPrompt: byId<HTMLButtonElement>("copy-prompt"),
  straighten: byId<HTMLInputElement>("straighten"),
  keysToggle: byId<HTMLButtonElement>("keys-toggle"),
  keys: byId<HTMLElement>("keys"),
  copyStatus: byId<HTMLElement>("copy-status"),
  fallback: byId<HTMLElement>("copy-fallback"),
  fallbackText: byId<HTMLTextAreaElement>("copy-fallback-text"),
  fallbackClose: byId<HTMLButtonElement>("copy-fallback-close"),
  announce: byId<HTMLElement>("announce"),
  about: byId<HTMLElement>("about"),
  bar: byId<HTMLElement>("bar"),
  barInfo: byId<HTMLElement>("bar-info"),
  barPrev: byId<HTMLButtonElement>("bar-prev"),
  barNext: byId<HTMLButtonElement>("bar-next"),
  barMore: byId<HTMLButtonElement>("bar-more"),
  barList: byId<HTMLButtonElement>("bar-list"),
  barDetails: byId<HTMLElement>("bar-details"),
};

type Phase =
  | { kind: "empty" }
  | { kind: "checking" }
  | { kind: "error"; message: string }
  | { kind: "ready"; view: ViewState; result: ApplyResult };

let phase: Phase = { kind: "empty" };
let mode: "edit" | "review" = "edit";
let filter: Filter = "all";
let selected: string | null = null;
let showChanges = false;
/**
 * Rule and words of every finding the user ignored and every fix they undid, taken when edit mode
 * begins and applied again when the edited text is checked.
 */
let kept: KeptKeys = { ignored: new Map(), reverted: new Map() };
const keepNothing = () => {
  kept = { ignored: new Map(), reverted: new Map() };
};
/** What review looked like when edit mode began, so leaving without a change restores it. */
let editBase: { text: string; phase: Phase; selected: string | null } | null = null;
/** Bumped on every check, so a slow analysis that finishes after a newer one is dropped. */
let generation = 0;
let sheetOpen = false;
let moreOpen = false;

/* Derived on every draw. */
let rows: Row[] = [];
let listed: Row[] = [];
let texts: CopyTexts | null = null;

function messageOf(e: unknown): string {
  return e instanceof Error ? e.message : String(e);
}

function readyPhase(view: ViewState): Phase {
  return { kind: "ready", view, result: result(view) };
}

const selectedRow = (): Row | undefined => listed.find((r) => r.finding.id === selected);
const isPhoneLayout = () => !oneScreen.matches;

/* ---- Live messages --------------------------------------------------------------------- */

const timers = new Map<
  HTMLElement,
  { frame?: number | undefined; timer?: ReturnType<typeof setTimeout> }
>();

/** Writes a message after a clear, so the same words twice in a row are read twice. */
function say(region: HTMLElement, message: string, clearAfter?: number): void {
  const t = timers.get(region) ?? {};
  clearTimeout(t.timer);
  if (t.frame !== undefined) cancelAnimationFrame(t.frame);
  region.textContent = "";
  t.frame = requestAnimationFrame(() => {
    t.frame = undefined;
    region.textContent = message;
    if (clearAfter) t.timer = setTimeout(() => (region.textContent = ""), clearAfter);
  });
  timers.set(region, t);
}

/* ---- Drawing --------------------------------------------------------------------------- */

/**
 * Disabled buttons stay focusable (aria-disabled) and say why: a title for the mouse, and the
 * same reason as the accessible description, from a hidden element next to the button.
 */
function setEnabled(button: HTMLButtonElement, enabled: boolean, reason: string): void {
  if (enabled) {
    button.removeAttribute("aria-disabled");
    button.removeAttribute("title");
    button.removeAttribute("aria-describedby");
    return;
  }
  const id = `${button.id}-reason`;
  let why = document.getElementById(id);
  if (!why) {
    why = document.createElement("span");
    why.id = id;
    why.hidden = true;
    button.after(why);
  }
  why.textContent = reason;
  button.setAttribute("aria-disabled", "true");
  button.setAttribute("aria-describedby", id);
  button.title = reason;
}

const isEnabled = (button: HTMLButtonElement) => button.getAttribute("aria-disabled") !== "true";

function setText(node: HTMLElement, text: string): void {
  // Rewriting the same text would make screen readers announce it again.
  if (node.textContent !== text) node.textContent = text;
}

function drawText(): void {
  const editing = mode === "edit";
  ui.tabEdit.setAttribute("aria-pressed", String(editing));
  ui.tabReview.setAttribute("aria-pressed", String(!editing));
  ui.textPane.dataset.mode = mode;
  ui.input.hidden = !editing;
  // The hint is the textarea's description; in review it would be read out on its own.
  ui.inputHint.hidden = !editing;
  ui.output.hidden = editing;
  ui.loadExample.hidden = !editing;
  ui.clear.hidden = !editing;
  ui.changes.hidden = editing;
  ui.changes.setAttribute("aria-pressed", String(showChanges));
  if (!editing && phase.kind === "ready" && texts) {
    ui.output.replaceChildren(
      renderText(texts.shown, phase.view.analysis, {
        showChanges,
        ignored: phase.view.ignored,
        selected,
      }),
    );
  } else {
    ui.output.replaceChildren();
  }
}

function drawFindings(): void {
  const ready = phase.kind === "ready";
  const stale = ready && mode === "edit";
  const hasRows = ready && rows.length > 0;
  ui.stateEmpty.hidden = phase.kind !== "empty";
  ui.stateChecking.hidden = phase.kind !== "checking";
  ui.stateError.hidden = phase.kind !== "error";
  setText(ui.errorMessage, phase.kind === "error" ? phase.message : "");
  ui.stateEditing.hidden = !stale;
  ui.stateClean.hidden = !(ready && rows.length === 0);
  ui.stateFiltered.hidden = !(hasRows && listed.length === 0);
  ui.findings.classList.toggle("is-stale", stale);
  ui.findings.classList.toggle("has-rows", hasRows && !stale);
  for (const node of [ui.filters, ui.rows, ui.details]) node.inert = stale;

  ui.filters.hidden = !hasRows;
  const c = filterCounts(rows);
  for (const b of ui.filters.querySelectorAll<HTMLButtonElement>("button[data-filter]")) {
    const f = b.dataset.filter as Filter;
    b.setAttribute("aria-pressed", String(f === filter));
    const n = b.querySelector(".n");
    if (n) setText(n as HTMLElement, String(c[f]));
    b.setAttribute("aria-label", STRINGS.filterName(STRINGS.filters[f], c[f]));
  }

  ui.rows.hidden = !hasRows || listed.length === 0;
  ui.rows.replaceChildren(hasRows ? renderRows(listed, selected) : "");
  const at = listed.findIndex((r) => r.finding.id === selected);
  setText(ui.position, at === -1 ? "" : STRINGS.position(at + 1, listed.length));

  const row = selectedRow();
  ui.details.hidden = row === undefined;
  ui.details.replaceChildren(
    phase.kind === "ready" && row ? renderDetails(row, phase.view, rows) : "",
  );
}

function drawStatus(): void {
  if (phase.kind === "ready") {
    const c = counts(phase.view, phase.result);
    setText(ui.summary, STRINGS.summary(c.fixed, c.suggestions, c.review, c.accepted));
  } else {
    setText(ui.summary, "");
  }
  // In edit mode the buttons check the text first, so they only need some text to work on.
  const editing = mode === "edit" && ui.input.value.trim() !== "";
  const empty = mode === "edit" && !editing;
  setEnabled(ui.tabReview, !empty, STRINGS.nothingToCheck);
  setEnabled(ui.clear, ui.input.value !== "", STRINGS.nothingToClear);
  const ready = phase.kind === "ready" && mode === "review";
  const t = ready ? texts : null;
  setEnabled(ui.copyResult, editing || (t !== null && t.text !== ""), STRINGS.nothingToCopy);
  setEnabled(
    ui.acceptAll,
    editing ||
      (ready && phase.kind === "ready" && pendingSuggestions(phase.view, phase.result).length > 0),
    STRINGS.nothingToAccept,
  );
  setEnabled(ui.copyPrompt, editing || (t !== null && t.prompt !== ""), STRINGS.nothingToRewrite);
}

function drawBar(): void {
  const row = selectedRow();
  const show = phase.kind === "ready" && mode === "review" && row !== undefined;
  ui.bar.hidden = !show;
  document.documentElement.classList.toggle("has-bar", show);
  if (!show || phase.kind !== "ready" || !row) {
    ui.barInfo.replaceChildren();
    ui.barDetails.replaceChildren();
    return;
  }
  const at = listed.indexOf(row);
  ui.barInfo.replaceChildren(renderBarInfo(row));
  const nextLabel = ui.barNext.querySelector(".label");
  if (nextLabel) setText(nextLabel as HTMLElement, STRINGS.position(at + 1, listed.length));
  const nextName = ui.barNext.querySelector(".sr-only");
  if (nextName) setText(nextName as HTMLElement, STRINGS.next(at + 1, listed.length));
  setEnabled(ui.barPrev, at > 0, STRINGS.atFirst);
  setEnabled(ui.barNext, at < listed.length - 1, STRINGS.atLast);
  ui.barMore.setAttribute("aria-expanded", String(moreOpen));
  ui.barDetails.hidden = !moreOpen;
  ui.barDetails.replaceChildren(moreOpen ? renderDetails(row, phase.view, rows) : "");
}

/** Where focus was before a redraw, so it can land on the same control after it. */
function focusMark(): { host: HTMLElement; key: string | undefined } | null {
  const active = document.activeElement as HTMLElement | null;
  if (!active) return null;
  for (const host of [ui.details, ui.barDetails, ui.rows]) {
    if (host.contains(active)) return { host, key: active.dataset.key };
  }
  return null;
}

function restoreFocus(mark: ReturnType<typeof focusMark>): void {
  if (!mark) return;
  if (phase.kind === "error") {
    ui.stateError.focus();
    return;
  }
  let target: HTMLElement | null = null;
  if (mark.host === ui.rows) {
    target = ui.rows.querySelector<HTMLElement>('[aria-selected="true"]');
  } else {
    if (mark.key) target = mark.host.querySelector<HTMLElement>(`[data-key="${mark.key}"]`);
    target ??= mark.host.querySelector<HTMLElement>("button");
    target ??= ui.rows.querySelector<HTMLElement>('[aria-selected="true"]');
  }
  target?.focus({ preventScroll: true });
}

function draw(): void {
  const mark = focusMark();
  try {
    if (phase.kind === "ready") {
      rows = rowsOf(phase.view, phase.result);
      texts = copyTexts(phase.view, phase.result, ui.straighten.checked);
    } else {
      rows = [];
      texts = null;
    }
    listed = filterRows(rows, filter);
    selected = keepSelection(
      listed.map((r) => r.finding.id),
      selected,
    );
    drawText();
    drawFindings();
    drawStatus();
    drawBar();
  } catch (e) {
    phase = { kind: "error", message: messageOf(e) };
    mode = "edit";
    rows = [];
    listed = [];
    texts = null;
    drawText();
    drawFindings();
    drawStatus();
    drawBar();
  }
  restoreFocus(mark);
}

/* ---- Scrolling ------------------------------------------------------------------------- */

/**
 * Scrolls `pane` so `el` is in view: centred, or only as far as needed. Computed from offsets
 * and done with scrollTo, so the page itself never moves.
 */
function revealIn(pane: HTMLElement, el: Element, center: boolean): void {
  const pr = pane.getBoundingClientRect();
  const er = el.getBoundingClientRect();
  const top = er.top - pr.top - pane.clientTop + pane.scrollTop;
  const view = pane.clientHeight;
  const height = Math.min(er.height, view);
  let target: number;
  if (center) {
    target = top - (view - height) / 2;
  } else {
    const margin = Math.min(er.height, view / 4);
    if (top - margin < pane.scrollTop) target = top - margin;
    else if (top + height + margin > pane.scrollTop + view) target = top + height + margin - view;
    else return;
  }
  pane.scrollTo({ top: Math.max(0, target) });
}

/** On phones the text flows in the page: centre in the part of the window the bar leaves free. */
function revealInWindow(el: Element): void {
  const er = el.getBoundingClientRect();
  const bar = ui.bar.hidden ? 0 : ui.bar.offsetHeight;
  const free = window.innerHeight - bar;
  const target = window.scrollY + er.top - (free - Math.min(er.height, free)) / 2;
  window.scrollTo({ top: Math.max(0, target) });
}

function revealText(): void {
  const target = ui.output.querySelector(".sel, .anchor");
  if (!target) return;
  if (isPhoneLayout()) revealInWindow(target);
  else revealIn(ui.textBody, target, true);
}

function revealRow(): void {
  const row = ui.rows.querySelector('[aria-selected="true"]');
  if (row && !ui.rows.hidden) revealIn(ui.rows, row, false);
}

function ratioOf(el: HTMLElement): number {
  const max = el.scrollHeight - el.clientHeight;
  return max > 0 ? el.scrollTop / max : 0;
}

function setRatio(el: HTMLElement, ratio: number): void {
  el.scrollTop = ratio * (el.scrollHeight - el.clientHeight);
}

/* ---- Selection ------------------------------------------------------------------------- */

function announceSelection(): void {
  const at = listed.findIndex((r) => r.finding.id === selected);
  const row = listed[at];
  if (!row) return;
  const words = excerptOf(row.finding) || tagOf(row);
  say(ui.announce, STRINGS.announce(at + 1, listed.length, tagOf(row), words));
}

interface SelectHow {
  text?: boolean;
  row?: boolean;
  focusRow?: boolean;
}

function select(id: string | null, how: SelectHow = {}): void {
  if (id === null || phase.kind !== "ready") return;
  if (!listed.some((r) => r.finding.id === id)) filter = "all";
  const changed = id !== selected;
  selected = id;
  draw();
  if (how.focusRow)
    ui.rows.querySelector<HTMLElement>('[aria-selected="true"]')?.focus({ preventScroll: true });
  if (how.row ?? true) revealRow();
  if (how.text) revealText();
  if (changed) announceSelection();
}

function moveBy(delta: number, focusRow = false): void {
  const next = moveSelection(
    listed.map((r) => r.finding.id),
    selected,
    delta,
  );
  const inList = ui.rows.contains(document.activeElement);
  if (next !== null && next === selected) {
    // Already at that end of the list: say so, since nothing else changes.
    say(ui.announce, delta > 0 ? STRINGS.atLast : STRINGS.atFirst);
    return;
  }
  select(next, { text: true, focusRow: focusRow || inList });
}

/* ---- Edit and review ------------------------------------------------------------------- */

/**
 * Replaces the textarea's text through the editing commands where the browser has them, so
 * Ctrl+Z brings back what was there. An empty box is set directly, without focusing it, which on
 * a phone would open the on-screen keyboard.
 */
function setInput(text: string): void {
  const box = ui.input;
  if (box.value === text) return;
  if (box.value === "") {
    box.value = text;
    return;
  }
  box.focus({ preventScroll: true });
  box.select();
  let done = false;
  try {
    done =
      text === ""
        ? document.execCommand("delete")
        : document.execCommand("insertText", false, text);
  } catch {
    done = false;
  }
  if (!done || box.value !== text) box.value = text;
}

/** Offset in the clean text of a point inside the review text: removed words do not count. */
function cleanOffset(node: Node, offset: number): number | undefined {
  if (!ui.output.contains(node)) return undefined;
  const range = document.createRange();
  range.setStart(ui.output, 0);
  range.setEnd(node, offset);
  const part = range.cloneContents();
  for (const del of part.querySelectorAll("del")) del.remove();
  return part.textContent?.length ?? 0;
}

function caretFromPoint(x: number, y: number): number | undefined {
  const doc = document as Document & {
    caretPositionFromPoint?: (x: number, y: number) => { offsetNode: Node; offset: number } | null;
    caretRangeFromPoint?: (x: number, y: number) => Range | null;
  };
  const pos = doc.caretPositionFromPoint?.(x, y);
  if (pos) return cleanOffset(pos.offsetNode, pos.offset);
  const range = doc.caretRangeFromPoint?.(x, y);
  if (range) return cleanOffset(range.startContainer, range.startOffset);
  return undefined;
}

/** Where the selected finding sits in the clean text, so edit opens with the caret there. */
function selectedOffset(): number | undefined {
  const target = ui.output.querySelector(".sel, .anchor");
  return target ? cleanOffset(target, 0) : undefined;
}

/**
 * Edit mode edits the result: the textarea gets the clean text (as Copy result copies it, before
 * straightening quotes), so accepted changes stay in it. It opens at the same scroll position as
 * review, with the caret at `caret`, or at the selected finding.
 */
function enterEdit(caret?: number): void {
  if (sheetOpen) closeSheet(false);
  if (mode === "edit") {
    ui.input.focus();
    return;
  }
  const ratio = ratioOf(ui.textBody);
  const at = caret ?? selectedOffset() ?? 0;
  const clean = phase.kind === "ready" ? phase.result.text : ui.input.value;
  if (phase.kind === "ready") kept = keptKeys(phase.view, phase.result);
  editBase = { text: clean, phase, selected };
  mode = "edit";
  draw();
  setInput(clean);
  ui.input.focus({ preventScroll: true });
  ui.input.setSelectionRange(at, at);
  if (!isPhoneLayout()) setRatio(ui.input, ratio);
}

/**
 * Leaves edit mode and checks the text again. Findings ignored before come back ignored. With
 * nothing changed, review comes back as it was, undo history included.
 */
function finishEdit(): void {
  if (mode !== "edit") return;
  const text = ui.input.value;
  const hadFocus = document.activeElement === ui.input;
  if (text.trim() === "") {
    // A slow check of the text before must not come back over the empty box.
    generation++;
    phase = { kind: "empty" };
    editBase = null;
    draw();
    return;
  }
  const ratio = ratioOf(ui.input);
  const base = editBase;
  editBase = null;
  const after = () => {
    if (!isPhoneLayout()) setRatio(ui.textBody, ratio);
    if (hadFocus) {
      if (phase.kind === "error") ui.stateError.focus();
      else ui.tabReview.focus();
    }
  };
  if (base && base.text === text && base.phase.kind === "ready") {
    phase = base.phase;
    selected = base.selected;
    mode = "review";
    draw();
    after();
    return;
  }
  // Keep the same finding selected when the edit left it in place.
  const was = base?.phase.kind === "ready" ? rowsOf(base.phase.view, base.phase.result) : [];
  const keep = was.find((r) => r.finding.id === base?.selected);
  check(
    text,
    () => {
      if (phase.kind !== "ready" || !keep) return;
      const key = ignoreKey(keep.finding);
      selected = phase.view.analysis.findings.find((f) => ignoreKey(f) === key)?.id ?? null;
    },
    after,
  );
}

/**
 * Checks `text`; long texts after a paint, so "Checking..." shows first. `prepare` runs before the
 * result is drawn (to pick the selection), `after` once it is on the page (scroll and focus).
 */
function check(text: string, prepare?: () => void, after?: () => void): void {
  const mine = ++generation;
  const run = () => {
    if (mine !== generation) return;
    try {
      phase = readyPhase(recheck(text, kept));
      mode = "review";
    } catch (e) {
      phase = { kind: "error", message: messageOf(e) };
      mode = "edit";
    }
    selected = null;
    if (phase.kind === "ready") prepare?.();
    draw();
    after?.();
  };
  if (text.length > LARGE_INPUT) {
    phase = { kind: "checking" };
    draw();
    requestAnimationFrame(() => setTimeout(run, 0));
  } else {
    run();
  }
}

/** Starts over with a new text: nothing ignored, the first finding selected and in view. */
function startWith(text: string): void {
  keepNothing();
  editBase = null;
  filter = "all";
  setInput(text);
  ui.input.setSelectionRange(0, 0);
  ui.input.scrollTop = 0;
  ui.textBody.scrollTop = 0;
  if (text.trim() === "") {
    generation++;
    phase = { kind: "empty" };
    mode = "edit";
    draw();
    ui.input.focus();
    return;
  }
  check(text, undefined, () => {
    if (phase.kind === "error") ui.stateError.focus();
    else ui.tabReview.focus({ preventScroll: true });
  });
}

ui.tabEdit.addEventListener("click", () => enterEdit());
ui.tabReview.addEventListener("click", () => {
  if (isEnabled(ui.tabReview)) finishEdit();
});
ui.loadExample.addEventListener("click", () => startWith(SAMPLE));
ui.clear.addEventListener("click", () => {
  if (isEnabled(ui.clear)) startWith("");
});

ui.changes.addEventListener("click", () => {
  showChanges = !showChanges;
  draw();
  revealText();
});

ui.straighten.addEventListener("change", () => {
  hideFallback();
  draw();
});

let emptyBefore = false;
ui.input.addEventListener("beforeinput", () => {
  emptyBefore = ui.input.value.trim() === "";
});
ui.input.addEventListener("input", (event) => {
  const kind = (event as InputEvent).inputType;
  // Pasting or dropping a whole text into the empty box: check it straight away.
  if (emptyBefore && (kind === "insertFromPaste" || kind === "insertFromDrop")) {
    keepNothing();
    editBase = null;
    filter = "all";
    finishEdit();
    return;
  }
  drawStatus();
});

ui.input.addEventListener("keydown", (event) => {
  if (event.isComposing) return;
  // Escape closes the key list or the copy box first, if one is open, and stays in edit mode.
  if (event.key === "Escape" && closeInnermost(event.target)) {
    event.preventDefault();
    event.stopPropagation();
    return;
  }
  if (event.key === "Escape" || (event.key === "Enter" && (event.ctrlKey || event.metaKey))) {
    event.preventDefault();
    event.stopPropagation();
    finishEdit();
  }
});

/** Where a double click puts the caret: worked out on the first click, before any redraw. */
let clickCaret: number | undefined;

/**
 * Selecting a finding redraws the text: the old selection's removed words go and the new one's
 * appear, which can move the line under the pointer. Scrolls by the same amount, so the
 * highlight that was clicked stays where it was.
 */
function keepInPlace(ids: string, before: number): void {
  const now =
    [...ui.output.querySelectorAll<HTMLElement>("[data-ids]")].find((n) => n.dataset.ids === ids) ??
    ui.output.querySelector(".sel");
  if (!now) return;
  const delta = now.getBoundingClientRect().top - before;
  if (Math.abs(delta) < 0.5) return;
  if (isPhoneLayout()) window.scrollBy({ top: delta });
  else ui.textBody.scrollTop += delta;
}

ui.output.addEventListener("click", (event) => {
  // A double click edits the text with the caret there. The browser sends no dblclick when the
  // first click redrew the text, so it is read from the second click, with the caret found on
  // the first.
  if (event.detail === 2) {
    enterEdit(clickCaret ?? caretFromPoint(event.clientX, event.clientY));
    clickCaret = undefined;
    return;
  }
  clickCaret = caretFromPoint(event.clientX, event.clientY);
  const hit = (event.target as Element).closest<HTMLElement>("[data-ids]");
  const ids = hit?.dataset.ids?.split(" ").filter(Boolean) ?? [];
  if (!hit || ids.length === 0) return;
  const before = hit.getBoundingClientRect().top;
  const key = hit.dataset.ids ?? "";
  // A highlight shared by several findings selects the next one on each click.
  const at = selected === null ? -1 : ids.indexOf(selected);
  select(ids[(at + 1) % ids.length] ?? null, { row: true });
  keepInPlace(key, before);
});

/* ---- Findings -------------------------------------------------------------------------- */

for (const b of ui.filters.querySelectorAll<HTMLButtonElement>("button[data-filter]")) {
  b.addEventListener("click", () => {
    filter = b.dataset.filter as Filter;
    if (!FILTERS.includes(filter)) filter = "all";
    const before = selected;
    draw();
    revealRow();
    if (selected !== before) {
      revealText();
      announceSelection();
    }
  });
}

ui.rows.addEventListener("click", (event) => {
  const li = (event.target as Element).closest<HTMLElement>('[role="option"]');
  if (!li?.dataset.id) return;
  select(li.dataset.id, { focusRow: true, text: !sheetOpen });
  if (sheetOpen) {
    closeSheet(true);
    revealText();
  }
});

ui.rows.addEventListener("keydown", (event) => {
  if (event.key === "Home" || event.key === "End") {
    event.preventDefault();
    const ids = listed.map((r) => r.finding.id);
    select((event.key === "Home" ? ids[0] : ids[ids.length - 1]) ?? null, {
      text: true,
      focusRow: true,
    });
  } else if (event.key === "Enter" || event.key === " ") {
    // Space would scroll the list; Enter in the sheet picks the row and goes back to the text.
    event.preventDefault();
    if (sheetOpen) {
      closeSheet(true);
      revealText();
    }
  }
});

function outcome(before: RowState, row: Row | undefined, view: ViewState): string {
  if (!row) return "";
  if (row.state === "accepted" || row.state === "blocked") {
    const chosen = view.choices.get(row.finding.id);
    const label = chosen === undefined ? "" : (row.finding.options[chosen]?.label ?? "");
    return `${STRINGS.acceptedPrefix}${label}`;
  }
  if (row.state === "ignored") return STRINGS.ignored;
  if (row.state === "reverted" || (before === "accepted" && row.state === "pending")) {
    return STRINGS.undone;
  }
  if (before === "ignored") return STRINGS.restored;
  return tagOf(row);
}

function act(row: Row, action: Action): void {
  if (phase.kind !== "ready") return;
  const id = row.finding.id;
  let next: ViewState;
  try {
    next = applyAction(phase.view, row, action);
  } catch (e) {
    phase = { kind: "error", message: messageOf(e) };
    mode = "edit";
    draw();
    return;
  }
  hideFallback();
  phase = readyPhase(next);
  draw();
  const after = rows.find((r) => r.finding.id === id);
  if (phase.kind === "ready") say(ui.announce, outcome(row.state, after, phase.view));
}

function onDetailsClick(event: Event): void {
  const b = (event.target as Element).closest<HTMLButtonElement>("button[data-action]");
  if (!b || phase.kind !== "ready") return;
  const row = rows.find((r) => r.finding.id === b.dataset.id);
  if (b.dataset.action === "select") {
    select(b.dataset.id ?? null, { text: true });
    return;
  }
  if (!row) return;
  const action = actionsFor(row, phase.view).find(
    (a) =>
      a.type === b.dataset.action && (a.type !== "choose" || String(a.index) === b.dataset.option),
  );
  if (action) act(row, action);
}

ui.details.addEventListener("click", onDetailsClick);
ui.barDetails.addEventListener("click", onDetailsClick);

ui.acceptAll.addEventListener("click", () => {
  if (!isEnabled(ui.acceptAll)) return;
  if (mode === "edit") finishEdit();
  if (phase.kind !== "ready" || mode !== "review") return;
  const n = pendingSuggestions(phase.view, phase.result).length;
  const next = acceptAllSuggestions(phase.view);
  if (next === phase.view) return;
  hideFallback();
  phase = readyPhase(next);
  draw();
  say(ui.announce, STRINGS.acceptedAll(n));
});

/* ---- Phone bar and sheet --------------------------------------------------------------- */

ui.barPrev.addEventListener("click", () => {
  if (isEnabled(ui.barPrev)) moveBy(-1);
});
ui.barNext.addEventListener("click", () => {
  if (isEnabled(ui.barNext)) moveBy(1);
});
ui.barMore.addEventListener("click", () => {
  moreOpen = !moreOpen;
  drawBar();
});

/** Everything but the sheet, made inert while the sheet is open. */
function outside(): HTMLElement[] {
  return [ui.header, ui.skip, ui.textPane, ui.statusbar, ui.about, ui.footer, ui.bar].filter(
    (n): n is HTMLElement => n !== null,
  );
}

function openSheet(): void {
  if (phase.kind !== "ready" || sheetOpen) return;
  sheetOpen = true;
  ui.findings.classList.add("is-sheet");
  ui.findings.setAttribute("role", "dialog");
  ui.findings.setAttribute("aria-modal", "true");
  for (const n of outside()) n.inert = true;
  document.documentElement.classList.add("sheet-open");
  ui.barList.setAttribute("aria-expanded", "true");
  ui.sheetClose.hidden = false;
  draw();
  const option = ui.rows.querySelector<HTMLElement>('[aria-selected="true"]');
  (option ?? ui.sheetClose).focus({ preventScroll: true });
  revealRow();
}

function closeSheet(returnFocus: boolean): void {
  if (!sheetOpen) return;
  sheetOpen = false;
  ui.findings.classList.remove("is-sheet");
  ui.findings.removeAttribute("role");
  ui.findings.removeAttribute("aria-modal");
  for (const n of outside()) n.inert = false;
  document.documentElement.classList.remove("sheet-open");
  ui.barList.setAttribute("aria-expanded", "false");
  ui.sheetClose.hidden = true;
  if (returnFocus) ui.barList.focus({ preventScroll: true });
}

ui.barList.addEventListener("click", openSheet);
ui.sheetClose.addEventListener("click", () => closeSheet(true));

// The bar's height, for the page padding and scroll-padding that keep text out from under it.
new ResizeObserver(() => {
  const h = ui.bar.hidden ? 0 : ui.bar.offsetHeight;
  document.documentElement.style.setProperty("--bar-h", `${h}px`);
}).observe(ui.bar);

oneScreen.addEventListener("change", () => {
  closeSheet(false);
  draw();
});

/* ---- Copying --------------------------------------------------------------------------- */

function hideFallback(): void {
  ui.fallback.hidden = true;
  ui.fallbackText.value = "";
}

async function copy(text: string): Promise<void> {
  hideFallback();
  ui.copyStatus.textContent = "";
  try {
    if (!navigator.clipboard?.writeText) throw new Error("No clipboard access.");
    await navigator.clipboard.writeText(text);
    say(ui.copyStatus, STRINGS.copied, COPIED_MS);
  } catch {
    ui.fallback.hidden = false;
    ui.fallbackText.value = text;
    ui.fallbackText.focus();
    ui.fallbackText.select();
    say(ui.copyStatus, STRINGS.copyFailed);
  }
}

function copyResult(): void {
  if (!isEnabled(ui.copyResult)) return;
  if (mode === "edit") finishEdit();
  if (texts && texts.text !== "" && mode === "review") void copy(texts.text);
}

ui.copyResult.addEventListener("click", copyResult);
ui.copyPrompt.addEventListener("click", () => {
  if (!isEnabled(ui.copyPrompt)) return;
  if (mode === "edit") finishEdit();
  if (texts && texts.prompt !== "" && mode === "review") void copy(texts.prompt);
});
ui.fallbackClose.addEventListener("click", () => {
  hideFallback();
  ui.copyResult.focus();
});

/* ---- Keys ------------------------------------------------------------------------------ */

function setKeys(open: boolean): void {
  ui.keys.hidden = !open;
  ui.keysToggle.setAttribute("aria-expanded", String(open));
}

ui.keysToggle.addEventListener("click", () => setKeys(ui.keys.hidden !== false));

function isEditable(node: EventTarget | null): boolean {
  if (!(node instanceof HTMLElement)) return false;
  return (
    node instanceof HTMLInputElement ||
    node instanceof HTMLTextAreaElement ||
    node instanceof HTMLSelectElement ||
    node.isContentEditable
  );
}

/** Escape closes the innermost thing that is open, then leaves edit mode. */
function closeInnermost(target: EventTarget | null): boolean {
  if (!ui.keys.hidden) {
    setKeys(false);
    if (ui.keys.contains(document.activeElement)) ui.keysToggle.focus();
    return true;
  }
  if (!ui.fallback.hidden) {
    hideFallback();
    ui.copyResult.focus();
    return true;
  }
  if (sheetOpen) {
    closeSheet(true);
    return true;
  }
  if (moreOpen && !ui.bar.hidden) {
    moreOpen = false;
    drawBar();
    ui.barMore.focus();
    return true;
  }
  if (mode === "edit" && !isEditable(target)) {
    finishEdit();
    return true;
  }
  return false;
}

function run(s: Shortcut): boolean {
  if (s.type === "keys") {
    setKeys(ui.keys.hidden !== false);
    return true;
  }
  if (sheetOpen && s.type !== "move") return false;
  if (s.type === "edit") {
    enterEdit();
    return true;
  }
  if (s.type === "copy") {
    copyResult();
    return true;
  }
  if (phase.kind !== "ready" || mode !== "review") return false;
  if (s.type === "move") {
    moveBy(s.delta);
    return true;
  }
  const row = selectedRow();
  if (!row) return false;
  const action = actionForShortcut(s, row, phase.view);
  if (!action) return false;
  act(row, action);
  return true;
}

document.addEventListener("keydown", (event) => {
  if (event.defaultPrevented) return;
  if (event.key === "Escape") {
    if (!event.isComposing && closeInnermost(event.target)) event.preventDefault();
    return;
  }
  const s = shortcutOf({
    key: event.key,
    code: event.code,
    ctrlKey: event.ctrlKey,
    metaKey: event.metaKey,
    altKey: event.altKey,
    isComposing: event.isComposing,
    editable: isEditable(event.target),
  });
  if (!s) return;
  // Arrow keys move the selection only in the workspace; elsewhere they keep scrolling the page.
  // On one screen nothing else is in view, so they also work from the page itself. In the flowing
  // layout the page scrolls, so they need focus inside the workspace.
  if (event.key.startsWith("Arrow")) {
    const t = event.target as Node;
    const inTool = ui.tool.contains(t) || ui.bar.contains(t);
    const onPage =
      !isPhoneLayout() && t === document.body && ui.tool.getBoundingClientRect().bottom > 0;
    if (!inTool && !onPage) return;
  }
  if (run(s)) event.preventDefault();
});

/* ---- Start ----------------------------------------------------------------------------- */

// The browser may restore the textarea on back and forward navigation.
if (ui.input.value.trim() !== "") check(ui.input.value);
else draw();
