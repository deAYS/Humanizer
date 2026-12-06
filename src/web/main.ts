import "./styles.css";
import type { ApplyResult } from "../core/index.ts";
import { rewritePrompt } from "./prompt.ts";
import { straightenResult } from "./quotes.ts";
import { renderFindings, renderResult } from "./render.ts";
import { SAMPLE } from "./sample.ts";
import type { ViewState } from "./state.ts";
import {
  acceptAllSuggestions,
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
  stateClean: byId<HTMLElement>("state-clean"),
  groupsHost: byId<HTMLDivElement>("groups-host"),
  themeToggle: byId<HTMLButtonElement>("theme-toggle"),
};

type Phase =
  | { kind: "empty" }
  | { kind: "checking" }
  | { kind: "error"; message: string }
  | { kind: "ready"; view: ViewState; result: ApplyResult; prompt: string };

let phase: Phase = { kind: "empty" };
/** Bumped on every edit, so an analysis that finishes after a newer edit is dropped. */
let generation = 0;
let debounce: ReturnType<typeof setTimeout> | undefined;
/** The finding last jumped to, kept across re-renders: its row or its marker in the text. */
let current: { where: "row" | "ref"; findingId: string } | null = null;

function messageOf(e: unknown): string {
  return e instanceof Error ? e.message : String(e);
}

function ready(view: ViewState): Phase {
  const r = result(view);
  return { kind: "ready", view, result: r, prompt: rewritePrompt(view.analysis, r, view.ignored) };
}

/* ---- Rendering ----------------------------------------------------------------------- */

function setEnabled(button: HTMLButtonElement, enabled: boolean, reason: string): void {
  if (enabled) {
    button.removeAttribute("aria-disabled");
    button.removeAttribute("title");
  } else {
    button.setAttribute("aria-disabled", "true");
    button.title = reason;
  }
}

const isEnabled = (button: HTMLButtonElement) => button.getAttribute("aria-disabled") !== "true";

/** The result as shown and copied: with straight quotes when that setting is on. */
function shownResult(r: ApplyResult): ApplyResult {
  return ui.straighten.checked ? straightenResult(r) : r;
}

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
    ui.outputHost.replaceChildren();
    ui.groupsHost.replaceChildren();
    setSummary("");
    setEnabled(ui.copyResult, false, STRINGS.nothingToCopy);
    setEnabled(ui.acceptAll, false, STRINGS.nothingToAccept);
    setEnabled(ui.copyPrompt, false, STRINGS.nothingToRewrite);
    return;
  }

  const { view, result: r, prompt } = phase;
  const showChanges = ui.showChanges.checked;
  const shown = shownResult(r);
  ui.outputHost.replaceChildren(renderResult(shown, view.analysis, showChanges));
  ui.groupsHost.replaceChildren(renderFindings(view, r, showChanges));
  const c = counts(view, r);
  setSummary(STRINGS.summary(c.fixed, c.suggestions, c.review));
  ui.stateClean.hidden = view.analysis.findings.length > 0;

  setEnabled(ui.copyResult, shown.text !== "", STRINGS.nothingToCopy);
  setEnabled(ui.acceptAll, pendingSuggestions(view, r).length > 0, STRINGS.nothingToAccept);
  setEnabled(ui.copyPrompt, prompt !== "", STRINGS.nothingToRewrite);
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

ui.showChanges.addEventListener("change", render);
ui.straighten.addEventListener("change", render);

/* ---- Findings ------------------------------------------------------------------------ */

function update(next: ViewState): void {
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

ui.groupsHost.addEventListener("click", (event) => {
  const b = (event.target as Element).closest<HTMLButtonElement>("button[data-action]");
  if (!b || phase.kind !== "ready") return;
  const id = b.dataset.id as string;
  const v = phase.view;
  try {
    if (b.dataset.action === "choose") update(toggle(v, id, Number(b.dataset.option)));
    else if (b.dataset.action === "toggle") update(toggle(v, id));
    else update(ignore(v, id));
  } catch (e) {
    phase = { kind: "error", message: messageOf(e) };
    render();
    return;
  }
  // The row was drawn again; keep the keyboard in the same row.
  const first = rowFor(id)?.querySelector("button");
  (first ?? ui.findingsTitle).focus();
});

ui.acceptAll.addEventListener("click", () => {
  if (!isEnabled(ui.acceptAll) || phase.kind !== "ready") return;
  update(acceptAllSuggestions(phase.view));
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

function say(message: string, clearAfter?: number): void {
  clearTimeout(statusTimer);
  ui.copyStatus.textContent = "";
  // A fresh text node after a clear, so "Copied" twice in a row is announced twice.
  requestAnimationFrame(() => {
    ui.copyStatus.textContent = message;
    if (clearAfter) statusTimer = setTimeout(() => (ui.copyStatus.textContent = ""), clearAfter);
  });
}

function hideFallback(): void {
  ui.fallback.hidden = true;
  ui.fallbackText.value = "";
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
  if (!isEnabled(ui.copyResult) || phase.kind !== "ready") return;
  void copy(shownResult(phase.result).text);
});

ui.copyPrompt.addEventListener("click", () => {
  if (!isEnabled(ui.copyPrompt) || phase.kind !== "ready") return;
  void copy(phase.prompt);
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
