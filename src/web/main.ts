import "./styles.css";
import type { ApplyResult } from "../core/index.ts";
import type { CopyTexts } from "./prompt.ts";
import { copyTexts } from "./prompt.ts";
import { renderFindings, renderResult } from "./render.ts";
import { SAMPLE } from "./sample.ts";
import type { ViewState } from "./state.ts";
import {
  acceptAllSuggestions,
  acceptRuleSuggestions,
  counts,
  createState,
  ignore,
  pendingSuggestions,
  result,
  toggle,
} from "./state.ts";
import { STRINGS } from "./strings.ts";

/** Inputs longer than this show "Checking..." and are analysed after the next paint. */
const LARGE_INPUT = 20_000;
const DEBOUNCE_MS = 250;
const COPIED_MS = 2000;
const THEME_KEY = "humanizer-theme";

function byId<T extends HTMLElement>(id: string): T {
  const node = document.getElementById(id);
  if (!node) throw new Error(`The page has no element #${id}.`);
  return node as T;
}

const ui = {
  input: byId<HTMLTextAreaElement>("input"),
  loadExample: byId<HTMLButtonElement>("load-example"),
  clear: byId<HTMLButtonElement>("clear"),
  straighten: byId<HTMLInputElement>("straighten"),
  showChanges: byId<HTMLInputElement>("show-changes"),
  copyResult: byId<HTMLButtonElement>("copy-result"),
  acceptAll: byId<HTMLButtonElement>("accept-all"),
  copyPrompt: byId<HTMLButtonElement>("copy-prompt"),
  copyStatus: byId<HTMLParagraphElement>("copy-status"),
  fallback: byId<HTMLDivElement>("copy-fallback"),
  fallbackText: byId<HTMLTextAreaElement>("copy-fallback-text"),
  stateEmpty: byId<HTMLElement>("state-empty"),
  stateChecking: byId<HTMLElement>("state-checking"),
  stateError: byId<HTMLElement>("state-error"),
  errorMessage: byId<HTMLElement>("error-message"),
  outputHost: byId<HTMLDivElement>("output-host"),
  findings: byId<HTMLElement>("findings"),
  findingsTitle: byId<HTMLElement>("findings-title"),
  summary: byId<HTMLParagraphElement>("summary"),
  weakNote: byId<HTMLParagraphElement>("weak-note"),
  stateClean: byId<HTMLElement>("state-clean"),
  groupsHost: byId<HTMLDivElement>("groups-host"),
  themeToggle: byId<HTMLButtonElement>("theme-toggle"),
};

type Phase =
  | { kind: "empty" }
  | { kind: "checking" }
  | { kind: "error"; message: string }
  | { kind: "ready"; view: ViewState; result: ApplyResult };

let phase: Phase = { kind: "empty" };
/** Bumped on every edit, so an analysis that finishes after a newer edit is dropped. */
let generation = 0;
let debounce: ReturnType<typeof setTimeout> | undefined;
/** The finding last jumped to, kept across re-renders: its row or its marker in the text. */
let current: { where: "row" | "ref"; findingId: string } | null = null;
/** What the copy buttons copy, as last drawn. */
let texts: CopyTexts | null = null;

function messageOf(e: unknown): string {
  return e instanceof Error ? e.message : String(e);
}

function ready(view: ViewState): Phase {
  return { kind: "ready", view, result: result(view) };
}

/* ---- Rendering ----------------------------------------------------------------------- */

/**
 * Disabled buttons stay focusable (aria-disabled) and say why: a title for the mouse, and the
 * same reason as the accessible description, from a hidden element next to the button.
 */
function reasonFor(button: HTMLButtonElement): HTMLElement {
  const id = `${button.id}-reason`;
  const existing = document.getElementById(id);
  if (existing) return existing;
  const span = document.createElement("span");
  span.id = id;
  span.hidden = true;
  button.after(span);
  return span;
}

function setEnabled(button: HTMLButtonElement, enabled: boolean, reason: string): void {
  if (enabled) {
    button.removeAttribute("aria-disabled");
    button.removeAttribute("title");
    button.removeAttribute("aria-describedby");
  } else {
    const why = reasonFor(button);
    why.textContent = reason;
    button.setAttribute("aria-disabled", "true");
    button.setAttribute("aria-describedby", why.id);
    button.title = reason;
  }
}

const isEnabled = (button: HTMLButtonElement) => button.getAttribute("aria-disabled") !== "true";

function setSummary(text: string): void {
  // Rewriting the same text would make screen readers announce it again.
  if (ui.summary.textContent !== text) ui.summary.textContent = text;
}

function draw(): void {
  ui.stateEmpty.hidden = phase.kind !== "empty";
  ui.stateChecking.hidden = phase.kind !== "checking";
  ui.stateError.hidden = phase.kind !== "error";
  ui.outputHost.hidden = phase.kind !== "ready";
  ui.findings.hidden = phase.kind !== "ready";
  ui.errorMessage.textContent = phase.kind === "error" ? phase.message : "";

  if (phase.kind !== "ready") {
    texts = null;
    ui.outputHost.replaceChildren();
    ui.groupsHost.replaceChildren();
    ui.weakNote.hidden = true;
    setSummary("");
    setEnabled(ui.copyResult, false, STRINGS.nothingToCopy);
    setEnabled(ui.acceptAll, false, STRINGS.nothingToAccept);
    setEnabled(ui.copyPrompt, false, STRINGS.nothingToRewrite);
    return;
  }

  const { view, result: r } = phase;
  const showChanges = ui.showChanges.checked;
  const t = copyTexts(view, r, ui.straighten.checked);
  texts = t;
  ui.outputHost.replaceChildren(renderResult(t.shown, view.analysis, showChanges, view.ignored));
  ui.groupsHost.replaceChildren(renderFindings(view, r, showChanges));
  const c = counts(view, r);
  setSummary(STRINGS.summary(c.fixed, c.suggestions, c.review));
  const covered = new Set(r.covered);
  ui.weakNote.hidden = !view.analysis.findings.some(
    (f) => f.signal === "weak" && !covered.has(f.id),
  );
  ui.stateClean.hidden = view.analysis.findings.length > 0;

  setEnabled(ui.copyResult, t.text !== "", STRINGS.nothingToCopy);
  setEnabled(ui.acceptAll, pendingSuggestions(view, r).length > 0, STRINGS.nothingToAccept);
  setEnabled(ui.copyPrompt, t.prompt !== "", STRINGS.nothingToRewrite);
  markCurrent();
}

function render(): void {
  try {
    draw();
  } catch (e) {
    phase = { kind: "error", message: messageOf(e) };
    draw();
  }
}

/* ---- Checking ------------------------------------------------------------------------ */

function check(): void {
  clearTimeout(debounce);
  debounce = undefined;
  hideFallback();
  current = null;
  const text = ui.input.value;
  const mine = ++generation;
  if (text.trim() === "") {
    phase = { kind: "empty" };
    render();
    return;
  }
  const run = () => {
    if (mine !== generation) return;
    try {
      phase = ready(createState(text));
    } catch (e) {
      phase = { kind: "error", message: messageOf(e) };
    }
    render();
  };
  if (text.length > LARGE_INPUT) {
    phase = { kind: "checking" };
    render();
    // Let "Checking..." paint before the analysis blocks the page.
    requestAnimationFrame(() => setTimeout(run, 0));
  } else {
    run();
  }
}

ui.input.addEventListener("input", () => {
  generation++;
  clearTimeout(debounce);
  debounce = setTimeout(check, DEBOUNCE_MS);
});

/** Runs a check the debounce is still holding, so a button acts on the text as it is now. */
function flushPending(): void {
  if (debounce !== undefined) check();
}

/**
 * Replaces the whole input through the editing commands where the browser has them, so Ctrl+Z
 * brings back what was there.
 */
function replaceInput(text: string): void {
  const box = ui.input;
  box.focus();
  box.select();
  let done = false;
  try {
    done =
      text === ""
        ? box.value === "" || document.execCommand("delete")
        : document.execCommand("insertText", false, text);
  } catch {
    done = false;
  }
  if (!done || box.value !== text) box.value = text;
  box.setSelectionRange(0, 0);
  box.scrollTop = 0;
  check();
}

ui.loadExample.addEventListener("click", () => {
  replaceInput(SAMPLE);
  ui.loadExample.focus();
});

ui.clear.addEventListener("click", () => replaceInput(""));

for (const box of [ui.showChanges, ui.straighten]) {
  box.addEventListener("change", () => {
    hideFallback();
    render();
  });
}

/* ---- Findings ------------------------------------------------------------------------ */

function update(next: ViewState): void {
  hideFallback();
  try {
    phase = ready(next);
  } catch (e) {
    phase = { kind: "error", message: messageOf(e) };
  }
  render();
}

function rowFor(findingId: string): HTMLElement | undefined {
  for (const li of ui.groupsHost.querySelectorAll<HTMLElement>("li.finding")) {
    if (li.dataset.id === findingId) return li;
  }
  return undefined;
}

function blockFor(ruleId: string): HTMLElement | undefined {
  for (const li of ui.groupsHost.querySelectorAll<HTMLElement>("li.rule-block")) {
    if (li.dataset.rule === ruleId) return li;
  }
  return undefined;
}

/** When an action ended in the error state, moves focus to the message. */
function focusError(): boolean {
  if (phase.kind !== "error") return false;
  ui.stateError.focus();
  return true;
}

/** After an action: the error when there is one, else `target`, else the findings heading. */
function focusAfter(target: HTMLElement | null | undefined): void {
  if (!focusError()) (target ?? ui.findingsTitle).focus();
}

ui.groupsHost.addEventListener("click", (event) => {
  const b = (event.target as Element).closest<HTMLButtonElement>("button[data-action]");
  if (!b || phase.kind !== "ready") return;
  const { action, id, rule, option } = b.dataset;
  // The text changed since this list was drawn: check it first, then act only if the finding
  // is still there (the list it was in has just been replaced).
  flushPending();
  if (phase.kind !== "ready") return;
  const v = phase.view;
  const known = v.analysis.findings.some((f) => (rule ? f.ruleId === rule : f.id === id));
  if (!known) {
    focusAfter(null);
    return;
  }
  try {
    if (action === "accept-rule") update(acceptRuleSuggestions(v, rule as string));
    else if (action === "choose") update(toggle(v, id as string, Number(option)));
    else if (action === "toggle") update(toggle(v, id as string));
    else update(ignore(v, id as string));
  } catch (e) {
    phase = { kind: "error", message: messageOf(e) };
    render();
  }
  // The row was drawn again; keep the keyboard in the same row, or the rule's first row.
  const where = rule ? blockFor(rule) : rowFor(id as string);
  focusAfter(where?.querySelector<HTMLElement>("li.finding button"));
});

ui.acceptAll.addEventListener("click", () => {
  flushPending();
  if (!isEnabled(ui.acceptAll) || phase.kind !== "ready") return;
  update(acceptAllSuggestions(phase.view));
  focusError();
});

/* ---- Footnote jumps ------------------------------------------------------------------ */

function markCurrent(): void {
  for (const node of document.querySelectorAll(".is-current")) node.classList.remove("is-current");
  if (!current) return;
  const { where, findingId } = current;
  const target =
    where === "row"
      ? rowFor(findingId)
      : [...ui.outputHost.querySelectorAll<HTMLElement>("a.ref")].find(
          (a) => a.dataset.id === findingId,
        );
  target?.classList.add("is-current");
  // The underlined words that finding points at.
  for (const hit of ui.outputHost.querySelectorAll<HTMLElement>("span.hit")) {
    if (hit.dataset.ids?.split(" ").includes(findingId)) hit.classList.add("is-current");
  }
}

// Markers and row numbers are real links (#finding-3, #ref-3). The handler adds what a plain
// jump lacks: focus lands on the target and it is marked, without filling the history.
document.addEventListener("click", (event) => {
  const a = (event.target as Element).closest<HTMLAnchorElement>(
    'a[href^="#finding-"], a[href^="#ref-"]',
  );
  if (!a || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey)
    return;
  const target = document.getElementById(a.hash.slice(1));
  if (!target) return;
  event.preventDefault();
  const findingId = target.dataset.id;
  current = findingId ? { where: target.matches("a.ref") ? "ref" : "row", findingId } : null;
  markCurrent();
  target.focus({ preventScroll: true });
  target.scrollIntoView({ block: "center" });
});

/* ---- Copying ------------------------------------------------------------------------- */

let statusTimer: ReturnType<typeof setTimeout> | undefined;
let statusFrame: number | undefined;

function clearStatus(): void {
  clearTimeout(statusTimer);
  if (statusFrame !== undefined) cancelAnimationFrame(statusFrame);
  statusFrame = undefined;
  ui.copyStatus.textContent = "";
}

function say(message: string, clearAfter?: number): void {
  clearStatus();
  // A fresh text node after a clear, so "Copied" twice in a row is announced twice.
  statusFrame = requestAnimationFrame(() => {
    statusFrame = undefined;
    ui.copyStatus.textContent = message;
    if (clearAfter) statusTimer = setTimeout(() => (ui.copyStatus.textContent = ""), clearAfter);
  });
}

/** Hides the copy fallback and the copy message: both describe text that is about to change. */
function hideFallback(): void {
  ui.fallback.hidden = true;
  ui.fallbackText.value = "";
  clearStatus();
}

async function copy(text: string): Promise<void> {
  hideFallback();
  try {
    if (!navigator.clipboard?.writeText) throw new Error("No clipboard access.");
    await navigator.clipboard.writeText(text);
    say(STRINGS.copied, COPIED_MS);
  } catch {
    ui.fallback.hidden = false;
    ui.fallbackText.value = text;
    ui.fallbackText.focus();
    ui.fallbackText.select();
    say(STRINGS.copyFailed);
  }
}

ui.copyResult.addEventListener("click", () => {
  flushPending();
  if (!isEnabled(ui.copyResult) || !texts) return;
  void copy(texts.text);
});

ui.copyPrompt.addEventListener("click", () => {
  flushPending();
  if (!isEnabled(ui.copyPrompt) || !texts) return;
  void copy(texts.prompt);
});

/* ---- Theme --------------------------------------------------------------------------- */

const darkQuery = window.matchMedia("(prefers-color-scheme: dark)");

function savedTheme(): string | null {
  try {
    return localStorage.getItem(THEME_KEY);
  } catch {
    return null;
  }
}

ui.themeToggle.hidden = false;
ui.themeToggle.addEventListener("click", () => {
  const next = document.documentElement.dataset.theme === "dark" ? "light" : "dark";
  document.documentElement.dataset.theme = next;
  try {
    localStorage.setItem(THEME_KEY, next);
  } catch {
    // Storage is off (private mode, policy): the choice lasts for this page only.
  }
});

darkQuery.addEventListener("change", () => {
  const saved = savedTheme();
  if (saved === "light" || saved === "dark") return;
  document.documentElement.dataset.theme = darkQuery.matches ? "dark" : "light";
});

/* ---- Start --------------------------------------------------------------------------- */

// The browser may restore the textarea on back and forward navigation.
if (ui.input.value.trim() !== "") check();
else render();
