// @vitest-environment happy-dom
import { describe, expect, it } from "vitest";
import type { Draft, FindingKind, Rule, Signal, Span } from "../src/core/index.ts";
import { renderBarInfo, renderDetails, renderRows, renderText } from "../src/web/render.ts";
import { SAMPLE } from "../src/web/sample.ts";
import type { ViewState } from "../src/web/state.ts";
import { acceptAllSuggestions, createState, ignore, result, toggle } from "../src/web/state.ts";
import { rowsOf } from "../src/web/workspace.ts";

function fakeRule(
  id: string,
  kind: FindingKind,
  span: Span,
  replacements: string[] = [],
  signal: Signal = "strong",
): Rule {
  return {
    id,
    name: id,
    category: "filler",
    kind,
    signal,
    summary: "",
    why: "",
    examples: [],
    detect(): Draft[] {
      return [
        {
          span,
          message: `${id} message`,
          options: replacements.map((r) => ({
            label: r || "remove",
            edit: { start: span.start, end: span.end, replacement: r },
          })),
        },
      ];
    },
  };
}

/** Text content without the parts hidden from screen readers. */
function spokenText(node: Element | DocumentFragment): string {
  const copy = node.cloneNode(true) as Element;
  for (const hidden of copy.querySelectorAll('[aria-hidden="true"]')) hidden.remove();
  return copy.textContent ?? "";
}

/** Text content as it looks: hidden-from-screen-reader text kept, screen-reader-only text left out. */
function seenText(node: Element | DocumentFragment): string {
  const copy = node.cloneNode(true) as Element;
  for (const hidden of copy.querySelectorAll(".sr-only")) hidden.remove();
  return copy.textContent ?? "";
}

function text(s: ViewState, selected: string | null = null, showChanges = false): HTMLElement {
  return renderText(result(s), s.analysis, { showChanges, ignored: s.ignored, selected });
}

//            0         1         2
//            0123456789012345678901234
const TEXT = "alpha beta gamma delta";
const rules = [
  fakeRule("fix-a", "fix", { start: 0, end: 6 }, [""]),
  fakeRule("sug-b", "suggestion", { start: 6, end: 10 }, ["B1", "B2"], "weak"),
  fakeRule("sug-c", "suggestion", { start: 8, end: 16 }, ["C"]),
  fakeRule("flag-d", "flag", { start: 17, end: 22 }),
];

describe("renderText", () => {
  it("shows the clean text, with open findings marked by kind", () => {
    const s = createState(TEXT, rules);
    const out = text(s);
    expect(out.textContent).toBe("beta gamma delta");
    expect(out.querySelector("del")).toBeNull();
    const marks = [...out.querySelectorAll("mark")];
    // sug-b (beta) and sug-c (ta gamma) overlap: one mark holds both.
    expect(marks.map((m) => [m.textContent, m.className, m.dataset.ids])).toEqual([
      ["beta gamma", "hit hit-suggestion", "sug-b@6 sug-c@8"],
      ["delta", "hit hit-flag", "flag-d@17"],
    ]);
  });

  it("shows the selected finding's removed words, struck through and tinted", () => {
    const s = createState(TEXT, rules);
    const out = text(s, "fix-a@0");
    const del = out.querySelector("del");
    expect(del?.textContent).toBe("alpha ");
    expect(del?.classList.contains("sel")).toBe(true);
    expect(del?.dataset.ids).toBe("fix-a@0");
    expect(out.textContent).toBe("alpha beta gamma delta");
  });

  it("shows every change with the changes toggle on", () => {
    const s = toggle(createState(TEXT, rules), "sug-b@6", 1);
    const out = text(s, null, true);
    expect([...out.querySelectorAll("del")].map((d) => d.textContent)).toEqual(["alpha ", "beta"]);
    expect(out.querySelector("ins")?.textContent).toBe("B2");
    expect(out.querySelector("ins")?.classList.contains("chg")).toBe(false);
    expect(out.querySelector(".sel")).toBeNull();
  });

  it("underlines changed words in the clean text and keeps removed words out", () => {
    const s = toggle(createState(TEXT, rules), "sug-b@6", 1);
    const out = text(s);
    expect(out.textContent).toBe(result(s).text);
    expect(out.textContent).toBe("B2 gamma delta");
    expect([...out.querySelectorAll("ins.chg")].map((i) => i.textContent)).toEqual(["B2"]);
    // sug-c starts inside the removed "beta": its mark takes the whole change.
    expect([...out.querySelectorAll("mark")].map((m) => m.dataset.ids)).toEqual([
      "sug-c@8",
      "flag-d@17",
    ]);
  });

  it("puts an accepted suggestion's removal and addition side by side when selected", () => {
    const s = toggle(createState(TEXT, rules), "sug-b@6", 1);
    const out = text(s, "sug-b@6");
    expect(out.querySelector("del.sel")?.textContent).toBe("beta");
    expect(out.querySelector("ins.sel")?.textContent).toBe("B2");
    expect(out.querySelector("ins.sel")?.classList.contains("chg")).toBe(false);
  });

  it("tints the mark that holds the selected open finding", () => {
    const s = createState(TEXT, rules);
    const out = text(s, "sug-c@8");
    const sel = [...out.querySelectorAll(".sel")];
    expect(sel.map((n) => [n.tagName, n.textContent])).toEqual([["MARK", "beta gamma"]]);
  });

  it("drops ignored findings' marks, and tints their words when selected", () => {
    const s = ignore(createState(TEXT, rules), "flag-d@17");
    expect([...text(s).querySelectorAll("mark")].map((m) => m.dataset.ids)).toEqual([
      "sug-b@6 sug-c@8",
    ]);
    const sel = text(s, "flag-d@17").querySelector("span.sel");
    expect(sel?.textContent).toBe("delta");
    expect((sel as HTMLElement).dataset.ids).toBe("flag-d@17");
  });

  it("leaves an anchor where a selected finding has no words of its own", () => {
    const empty = [fakeRule("gap", "flag", { start: 5, end: 5 })];
    const s = createState(TEXT, empty);
    const out = text(s, "gap@5");
    const anchor = out.querySelector(".anchor");
    expect(anchor?.getAttribute("aria-hidden")).toBe("true");
    expect(out.textContent).toBe(TEXT);
    expect(anchor?.previousSibling?.textContent).toBe("alpha");
  });

  it("does not mark findings covered by a deletion", () => {
    const covering = [
      fakeRule("cut", "suggestion", { start: 0, end: 16 }, [""]),
      fakeRule("inner", "flag", { start: 6, end: 10 }),
    ];
    const s = toggle(createState(TEXT, covering), "cut@0", 0);
    expect(text(s).querySelector("mark")).toBeNull();
  });

  it("treats user text as text, never as markup", () => {
    const hostile = '<img src=x onerror="alert(1)"> Great question! <b>bold</b>';
    const s = createState(hostile);
    const out = text(s, s.analysis.findings[0]?.id ?? null, true);
    expect(out.querySelector("img, b")).toBeNull();
    expect(out.textContent).toContain("<img src=x");
  });

  it("draws the example as its clean result", () => {
    const s = createState(SAMPLE);
    const out = text(s);
    expect(out.textContent).toBe(result(s).text);
    expect(out.textContent).not.toContain("Great question!");
    expect(out.querySelectorAll("mark").length).toBeGreaterThan(10);
  });
});

describe("renderRows", () => {
  it("draws one option per row: pointer, tag, words, rule", () => {
    const s = createState(TEXT, rules);
    const list = document.createElement("div");
    list.append(renderRows(rowsOf(s, result(s)), "sug-b@6"));
    const options = [...list.querySelectorAll<HTMLElement>("[role=option]")];
    expect(options.map((o) => o.getAttribute("role"))).toEqual(Array(4).fill("option"));
    expect(options.map((o) => o.id)).toEqual(["opt-0", "opt-1", "opt-2", "opt-3"]);
    expect(options.map((o) => o.getAttribute("aria-selected"))).toEqual([
      "false",
      "true",
      "false",
      "false",
    ]);
    // Roving tabindex: only the selected row is in the tab order.
    expect(options.map((o) => o.tabIndex)).toEqual([-1, 0, -1, -1]);
    expect(options.map((o) => spokenText(o))).toEqual([
      'fixed"alpha"fix-a',
      'suggestion"beta"sug-b',
      'suggestion"ta gamma"sug-c',
      'review"delta"flag-d',
    ]);
    expect(options[1]?.querySelector(".ptr")?.getAttribute("aria-hidden")).toBe("true");
  });

  it("tags rows by what happened to them", () => {
    let s = createState(TEXT, rules);
    s = toggle(s, "fix-a@0");
    s = toggle(s, "sug-b@6", 0);
    s = toggle(s, "sug-c@8", 0);
    s = ignore(s, "flag-d@17");
    const frag = renderRows(rowsOf(s, result(s)), null);
    const tags = [...frag.querySelectorAll(".tag")].map((t) => t.textContent);
    expect(tags).toEqual(["undone", "accepted", "conflict", "ignored"]);
  });
});

describe("renderDetails", () => {
  const detailsOf = (s: ViewState, id: string) => {
    const rows = rowsOf(s, result(s));
    const row = rows.find((r) => r.finding.id === id);
    if (!row) throw new Error(`no row ${id}`);
    const box = document.createElement("div");
    box.append(renderDetails(row, s, rows));
    return box;
  };

  it("names the rule, links its page and labels a weak signal", () => {
    const box = detailsOf(createState(TEXT, rules), "sug-b@6");
    const link = box.querySelector("a");
    expect(link?.getAttribute("href")).toBe("/Humanizer/rules/sug-b/");
    expect(box.querySelector(".weak")?.textContent).toBe("weak signal");
    expect(box.querySelector(".detail-message")?.textContent).toBe("sug-b message");
    expect(box.querySelector(".detail-note")?.textContent).toMatch(/^weak signal: common/);
  });

  it("offers each option with its key, then Ignore", () => {
    const box = detailsOf(createState(TEXT, rules), "sug-b@6");
    const buttons = [...box.querySelectorAll("button")];
    expect(buttons.map((b) => seenText(b))).toEqual(["1B1", "2B2", "iignore"]);
    expect(buttons.map((b) => spokenText(b))).toEqual(["Accept: B1", "Accept: B2", "ignore"]);
    expect(buttons.map((b) => b.getAttribute("aria-keyshortcuts"))).toEqual(["1", "2", "i"]);
    expect(buttons.map((b) => b.getAttribute("aria-pressed"))).toEqual(["false", "false", null]);
    expect(buttons.map((b) => [b.dataset.action, b.dataset.option, b.dataset.id])).toEqual([
      ["choose", "0", "sug-b@6"],
      ["choose", "1", "sug-b@6"],
      ["ignore", undefined, "sug-b@6"],
    ]);
    for (const b of buttons) {
      expect(b.type).toBe("button");
      expect(b.classList.contains("br")).toBe(true);
    }
  });

  it("shows an accepted suggestion as pressed, with Undo", () => {
    const box = detailsOf(toggle(createState(TEXT, rules), "sug-b@6", 1), "sug-b@6");
    expect(box.querySelector(".detail-status")?.textContent).toBe("Accepted: B2");
    const buttons = [...box.querySelectorAll("button")];
    expect(buttons.map((b) => b.dataset.key)).toEqual(["choose-0", "choose-1", "undo", "ignore"]);
    expect(buttons[1]?.getAttribute("aria-pressed")).toBe("true");
  });

  it("offers Undo on a fix and Redo once undone", () => {
    const s = createState(TEXT, rules);
    expect(seenText(detailsOf(s, "fix-a@0").querySelector("button") as Element)).toBe("uundo");
    const undone = detailsOf(toggle(s, "fix-a@0"), "fix-a@0");
    expect(seenText(undone.querySelector("button") as Element)).toBe("uredo");
    expect(undone.querySelector(".detail-status")?.textContent).toBe(
      "Undone. The original words are back.",
    );
  });

  it("says which finding blocks an accepted suggestion, with a button to it", () => {
    const s = acceptAllSuggestions(createState(TEXT, rules));
    const status = [...detailsOf(s, "sug-c@8").querySelectorAll(".detail-status")];
    const conflict = status.find((p) => p.textContent?.startsWith("Conflicts"));
    expect(conflict?.textContent).toBe('Conflicts with "beta". Undo that one to apply this.');
    const go = conflict?.querySelector("button") as HTMLButtonElement;
    expect([go.dataset.action, go.dataset.id]).toEqual(["select", "sug-b@6"]);
    expect(go.getAttribute("aria-label")).toBe('Show the finding for "beta"');
  });

  it("offers Undo on an ignored finding", () => {
    const box = detailsOf(ignore(createState(TEXT, rules), "flag-d@17"), "flag-d@17");
    expect(box.querySelector(".detail-status")?.textContent).toBe("Ignored");
    expect([...box.querySelectorAll("button")].map((b) => b.dataset.action)).toEqual(["undo"]);
  });

  it("names the example's first finding after its rule", () => {
    const s = createState(SAMPLE);
    const rows = rowsOf(s, result(s));
    const box = document.createElement("div");
    box.append(renderDetails(rows[0] as (typeof rows)[number], s, rows));
    expect(box.querySelector("a")?.textContent).toBe("Chatbot opener");
  });
});

describe("renderBarInfo", () => {
  it("shows the tag and the matched words", () => {
    const s = createState(TEXT, rules);
    const rows = rowsOf(s, result(s));
    const box = document.createElement("p");
    box.append(renderBarInfo(rows[3] as (typeof rows)[number]));
    expect(box.textContent).toBe('review "delta"');
  });
});
