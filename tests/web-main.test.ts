// @vitest-environment happy-dom
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it, vi } from "vitest";

/**
 * The page script against the real index.html markup: edit and review, the keys, and what is read
 * out. Layout (scrolling, the one-screen grid) is checked in a browser; happy-dom has none.
 */

// happy-dom replaces the global URL, so paths are built from the module's file name.
const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const read = (path: string) => readFileSync(join(root, path), "utf8");
const html = read("index.html");
const css = read("src/web/styles.css");
const mainTs = read("src/web/main.ts");
const body = /<body>([\s\S]*)<\/body>/.exec(html)?.[1] ?? "";

const undo: (() => void)[] = [];

afterEach(() => {
  for (const f of undo.splice(0)) f();
});

/** Loads the page script on a fresh copy of the page, one-screen or flowing. */
async function boot(oneScreen = true): Promise<void> {
  document.body.innerHTML = body;
  // Each boot adds document listeners; take them off again so the next boot starts clean.
  const added: [string, EventListenerOrEventListenerObject][] = [];
  const addListener = document.addEventListener;
  document.addEventListener = ((
    type: string,
    fn: EventListenerOrEventListenerObject,
    o?: never,
  ) => {
    added.push([type, fn]);
    addListener.call(document, type, fn, o);
  }) as typeof document.addEventListener;
  undo.push(() => {
    for (const [type, fn] of added) document.removeEventListener(type, fn);
    document.addEventListener = addListener;
  });
  window.matchMedia = ((query: string) => ({
    matches: query.includes("min-width: 900px") ? oneScreen : false,
    media: query,
    addEventListener() {},
    removeEventListener() {},
  })) as unknown as typeof window.matchMedia;
  globalThis.ResizeObserver ??= class {
    observe() {}
    unobserve() {}
    disconnect() {}
  } as unknown as typeof ResizeObserver;
  vi.resetModules();
  await import("../src/web/main.ts");
}

const $ = <T extends HTMLElement = HTMLElement>(selector: string) => {
  const node = document.querySelector<T>(selector);
  if (!node) throw new Error(`No ${selector} on the page.`);
  return node;
};

function press(key: string, target: Element = document.body): KeyboardEvent {
  const code = /^[a-z]$/.test(key) ? `Key${key.toUpperCase()}` : "";
  const event = new KeyboardEvent("keydown", { key, code, bubbles: true, cancelable: true });
  target.dispatchEvent(event);
  return event;
}

/** Announcements are written a frame later. */
const settle = (ms = 40) => new Promise((resolve) => setTimeout(resolve, ms));

const row = (rule: string) => $(`#rows [data-id^="${rule}@"]`);
const selectedRow = () => $('#rows [aria-selected="true"]');
const editing = () => $("#tab-edit").getAttribute("aria-pressed") === "true";

async function loadExample(): Promise<void> {
  $("#load-example").click();
  await settle();
}

/** Opens edit, appends to the text, and leaves with Esc, as a reader would. */
function editAndLeave(extra: string): void {
  press("e");
  expect(editing()).toBe(true);
  const box = $<HTMLTextAreaElement>("#input");
  box.value += extra;
  press("Escape", box);
  expect(editing()).toBe(false);
}

describe("edit keeps what review decided", () => {
  it("keeps an undone fix undone, and Copy result keeps its words", async () => {
    await boot();
    await loadExample();
    row("chat-opener").click();
    press("u");
    expect(row("chat-opener").dataset.state).toBe("reverted");

    editAndLeave(" Thanks.");
    expect(row("chat-opener").dataset.state).toBe("reverted");
    expect($("#output").textContent?.startsWith("Great question!")).toBe(true);

    const writeText = vi.fn(async (_text: string) => {});
    Object.defineProperty(navigator, "clipboard", { value: { writeText }, configurable: true });
    press("c");
    await settle();
    const copied = writeText.mock.calls[0]?.[0] ?? "";
    expect(copied.startsWith("Great question!")).toBe(true);
    expect(copied.endsWith("Thanks.")).toBe(true);
  });

  it("keeps an ignore after Accept all rewrote its words", async () => {
    await boot();
    await loadExample();
    row("inflated-significance").click();
    press("i");
    expect(row("inflated-significance").dataset.state).toBe("ignored");
    $("#accept-all").click();
    await settle();
    expect($("#announce").textContent).toBe("16 accepted");

    editAndLeave("\n\nEdited.");
    expect(row("inflated-significance").dataset.state).toBe("ignored");
    expect(row("inflated-significance").textContent).toContain("is a testament to");
  });
});

describe("Escape", () => {
  it("closes the key list first when pressed in the text box", async () => {
    await boot();
    await loadExample();
    press("e");
    $("#keys-toggle").click();
    expect($("#keys").hidden).toBe(false);
    const box = $("#input");
    press("Escape", box);
    expect($("#keys").hidden).toBe(true);
    expect(editing()).toBe(true);
    press("Escape", box);
    expect(editing()).toBe(false);
  });
});

describe("announcements", () => {
  it("says so when j or k meets the end of the list", async () => {
    await boot();
    await loadExample();
    press("k");
    await settle();
    expect($("#announce").textContent).toBe("This is the first finding");
    for (let i = 0; i < 30; i++) press("j");
    await settle();
    expect($("#announce").textContent).toBe("This is the last finding");
  });
});

describe("the text box", () => {
  it("describes itself only in edit mode", async () => {
    await boot();
    expect($("#input-hint").hidden).toBe(false);
    await loadExample();
    expect($("#input-hint").hidden).toBe(true);
    press("e");
    expect($("#input-hint").hidden).toBe(false);
  });

  it("disables review and clear, with a reason, while the box is empty", async () => {
    await boot();
    for (const id of ["#tab-review", "#clear"]) {
      const b = $(id);
      expect(b.getAttribute("aria-disabled"), id).toBe("true");
      const why = b.getAttribute("aria-describedby") ?? "";
      expect(document.getElementById(why)?.textContent, id).not.toBe("");
    }
    $("#tab-review").click();
    expect(editing()).toBe(true);
    await loadExample();
    press("e");
    expect($("#tab-review").hasAttribute("aria-disabled")).toBe(false);
    expect($("#clear").hasAttribute("aria-disabled")).toBe(false);
  });

  it("does not let a slow check come back over a box that was emptied", async () => {
    await boot();
    const box = $<HTMLTextAreaElement>("#input");
    box.value = "Great question! ".repeat(1500);
    press("Escape", box);
    expect($("#state-checking").hidden).toBe(false);
    box.value = "";
    press("Escape", box);
    await settle(150);
    expect($("#state-empty").hidden).toBe(false);
    expect($("#rows").hidden).toBe(true);
    expect(editing()).toBe(true);
  });
});

describe("arrow keys", () => {
  it("move the selection from the page on one screen", async () => {
    await boot(true);
    await loadExample();
    // The workspace is in view (happy-dom lays nothing out).
    $("#tool").getBoundingClientRect = () => ({ bottom: 500 }) as DOMRect;
    const first = selectedRow().dataset.id;
    expect(press("ArrowDown").defaultPrevented).toBe(true);
    expect(selectedRow().dataset.id).not.toBe(first);
  });

  it("scroll the page in the flowing layout unless focus is in the workspace", async () => {
    await boot(false);
    await loadExample();
    $("#tool").getBoundingClientRect = () => ({ bottom: 500 }) as DOMRect;
    const first = selectedRow().dataset.id;
    expect(press("ArrowDown").defaultPrevented).toBe(false);
    expect(selectedRow().dataset.id).toBe(first);
    expect(press("j").defaultPrevented).toBe(true);
    expect(selectedRow().dataset.id).not.toBe(first);
    expect(press("ArrowDown", $("#tab-review")).defaultPrevented).toBe(true);
  });
});

describe("styles and markup", () => {
  it("uses one breakpoint for the one-screen layout in the script and the styles", () => {
    const query = "(min-width: 900px) and (min-height: 500px)";
    expect(mainTs).toContain(`"${query}"`);
    expect(css).toContain(`@media ${query} {`);
    expect(css).toContain(`@media not (${query}) {`);
    expect(css).not.toContain("min-height: 600px");
  });

  it("shades on hover only where the pointer can hover", () => {
    // Drop the (hover: hover) blocks, then look for hover backgrounds left outside them.
    let rest = css;
    for (let at = rest.indexOf("@media (hover: hover)"); at !== -1; ) {
      let depth = 0;
      let i = rest.indexOf("{", at);
      for (; i < rest.length; i++) {
        if (rest[i] === "{") depth++;
        else if (rest[i] === "}" && --depth === 0) break;
      }
      rest = rest.slice(0, at) + rest.slice(i + 1);
      at = rest.indexOf("@media (hover: hover)");
    }
    const loose = [...rest.matchAll(/([^{}]*:hover[^{}]*)\{([^}]*)\}/g)].filter(([, sel, decl]) => {
      if (!/background/.test(decl ?? "")) return false;
      const list = (sel ?? "").split(",").map((s) => s.replace(/\/\*[\s\S]*?\*\//g, "").trim());
      // A rule that also applies without hover (".sel, .sel:hover") is not hover shading.
      return list.some((s) => s.includes(":hover") && !list.includes(s.replace(":hover", "")));
    });
    expect(loose.map(([, sel]) => sel?.trim())).toEqual([]);
  });

  it("gives every phone bar button a name", () => {
    document.body.innerHTML = body;
    for (const b of document.querySelectorAll("#bar button")) {
      expect(b.querySelector(".sr-only"), b.id).not.toBeNull();
    }
    expect($("#bar-more .sr-only").textContent).toBe("More about this finding");
    expect($("#bar-list .sr-only").textContent).toBe("All findings");
  });
});
