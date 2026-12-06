// @vitest-environment happy-dom
import { describe, expect, it } from "vitest";
import type { Draft, FindingKind, Rule, Signal, Span } from "../src/core/index.ts";
import { renderFindings, renderResult } from "../src/web/render.ts";
import { SAMPLE } from "../src/web/sample.ts";
import { createState, ignore, result, toggle } from "../src/web/state.ts";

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
function spokenText(node: Element): string {
  const copy = node.cloneNode(true) as Element;
  for (const hidden of copy.querySelectorAll('[aria-hidden="true"]')) hidden.remove();
  return copy.textContent ?? "";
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

describe("renderResult", () => {
  it("shows deletions, insertions and footnote markers when changes are on", () => {
    const s = toggle(createState(TEXT, rules), "sug-b@6", 1);
    const out = renderResult(result(s), s.analysis, true);
    expect(out.querySelector("del")?.textContent).toBe("alpha ");
    expect([...out.querySelectorAll("del")].map((d) => d.textContent)).toEqual(["alpha ", "beta"]);
    expect(out.querySelector("ins")?.textContent).toBe("B2");

    const markers = [...out.querySelectorAll("a.ref")];
    expect(markers.map((m) => m.textContent)).toEqual(["[1]", "[2]", "[3]", "[4]"]);
    expect(markers[1]?.getAttribute("href")).toBe("#finding-2");
    expect(markers[1]?.id).toBe("ref-2");
    // Rules outside the real set fall back to their id for a name.
    expect(markers[1]?.getAttribute("aria-label")).toBe("Finding 2: sug-b");

    // Markers sit after the change or at the end of the span: "B2[2]", "gamma[3]", "delta[4]".
    const flat = [...out.childNodes].map((n) => n.textContent).join("");
    expect(flat).toBe("alpha [1]betaB2[2] gamma[3] delta[4]");
  });

  it("shows the clean text and nothing else when changes are off", () => {
    const s = toggle(createState(TEXT, rules), "sug-b@6", 1);
    const out = renderResult(result(s), s.analysis, false);
    expect(out.textContent).toBe(result(s).text);
    expect(out.querySelector("del, ins, a")).toBeNull();
  });

  it("treats user text as text, never as markup", () => {
    const text = '<img src=x onerror="alert(1)"> Great question! <b>bold</b>';
    const s = createState(text);
    const out = renderResult(result(s), s.analysis, true);
    expect(out.querySelector("img, b")).toBeNull();
    expect(out.textContent).toContain("<img src=x");
  });

  it("hides markers for findings covered by a deletion", () => {
    const covering = [
      fakeRule("cut", "suggestion", { start: 0, end: 16 }, [""]),
      fakeRule("inner", "flag", { start: 6, end: 10 }),
    ];
    const s = toggle(createState(TEXT, covering), "cut@0", 0);
    const out = renderResult(result(s), s.analysis, true);
    expect([...out.querySelectorAll("a.ref")].map((m) => m.textContent)).toEqual(["[1]"]);
  });
});

describe("renderFindings", () => {
  it("groups rows under their headings with strong findings first", () => {
    const s = createState(TEXT, rules);
    const list = renderFindings(s, result(s), true);
    const headings = [...list.querySelectorAll("h3")].map(spokenText);
    expect(headings).toEqual(["Fixed automatically", "Suggestions", "Worth a second look"]);
    // The Markdown-style "### " is drawn, not read.
    expect(list.querySelector("h3")?.textContent).toBe("### Fixed automatically");
    const suggestionRows = [...(list.querySelectorAll("section")[1]?.querySelectorAll("li") ?? [])];
    expect(suggestionRows.map((li) => li.id)).toEqual(["finding-3", "finding-2"]);
  });

  it("leaves out empty groups", () => {
    const s = createState(TEXT, [fakeRule("flag-d", "flag", { start: 17, end: 22 })]);
    const headings = [...renderFindings(s, result(s), true).querySelectorAll("h3")];
    expect(headings.map(spokenText)).toEqual(["Worth a second look"]);
  });

  it("shows the number, rule link, message, excerpt and weak label", () => {
    const s = createState(TEXT, rules);
    const row = renderFindings(s, result(s), true).querySelector("#finding-2") as HTMLElement;
    expect(row.getAttribute("tabindex")).toBe("-1");
    const num = row.querySelector("a.num");
    expect(num?.textContent).toBe("[2]");
    expect(num?.getAttribute("href")).toBe("#ref-2");
    const link = row.querySelector('a[href="/Humanizer/rules/sug-b/"]');
    expect(link?.textContent).toBe("sug-b");
    expect(row.textContent).toContain("sug-b message");
    expect(row.querySelector(".excerpt")?.textContent).toBe('"beta"');
    const weak = row.querySelector(".weak");
    expect(weak?.textContent).toBe("weak signal");
    expect(weak?.getAttribute("title")).toBe(
      "Common in human writing too. It counts for more when other patterns are present.",
    );
  });

  it("drops the link back to the text when changes are off", () => {
    const s = createState(TEXT, rules);
    const row = renderFindings(s, result(s), false).querySelector("#finding-2") as HTMLElement;
    expect(row.querySelector("a.num")).toBeNull();
    expect(row.querySelector(".num")?.textContent).toBe("[2]");
  });

  it("offers each option plus Ignore on an open suggestion", () => {
    const s = createState(TEXT, rules);
    const row = renderFindings(s, result(s), true).querySelector("#finding-2") as HTMLElement;
    const buttons = [...row.querySelectorAll("button")];
    expect(buttons.map((b) => b.textContent)).toEqual([
      "[ Accept: B1 (finding 2) ]",
      "[ Accept: B2 (finding 2) ]",
      "[ Ignore finding 2 ]",
    ]);
    expect(buttons.map((b) => [b.dataset.action, b.dataset.id, b.dataset.option])).toEqual([
      ["choose", "sug-b@6", "0"],
      ["choose", "sug-b@6", "1"],
      ["ignore", "sug-b@6", undefined],
    ]);
    for (const b of buttons) expect(b.type).toBe("button");
  });

  it("shows an accepted suggestion with Undo, and a fix with Undo or Redo", () => {
    const s = toggle(createState(TEXT, rules), "sug-b@6", 1);
    const list = renderFindings(s, result(s), true);
    const row = list.querySelector("#finding-2") as HTMLElement;
    expect(row.querySelector(".status")?.textContent).toBe("Accepted: B2");
    expect([...row.querySelectorAll("button")].map((b) => b.dataset.action)).toEqual(["toggle"]);
    const fix = list.querySelector("#finding-1 button") as HTMLButtonElement;
    expect(fix.textContent).toBe("[ Undo finding 1 ]");

    const reverted = toggle(s, "fix-a@0");
    const again = renderFindings(reverted, result(reverted), true);
    expect(again.querySelector("#finding-1 button")?.textContent).toBe("[ Redo finding 1 ]");
  });

  it("says which finding blocks an accepted suggestion", () => {
    const s = toggle(toggle(createState(TEXT, rules), "sug-b@6", 0), "sug-c@8", 0);
    const row = renderFindings(s, result(s), true).querySelector("#finding-3") as HTMLElement;
    const conflict = row.querySelector(".conflict");
    expect(conflict?.textContent).toBe("Conflicts with [2]. Undo that one to apply this.");
    expect(conflict?.querySelector("a")?.getAttribute("href")).toBe("#finding-2");
  });

  it("marks ignored rows and lets them be restored", () => {
    const s = ignore(createState(TEXT, rules), "flag-d@17");
    const row = renderFindings(s, result(s), true).querySelector("#finding-4") as HTMLElement;
    expect(row.dataset.state).toBe("ignored");
    expect(row.querySelector(".status")?.textContent).toBe("Ignored");
    const button = row.querySelector("button") as HTMLButtonElement;
    expect([button.dataset.action, button.textContent]).toEqual(["ignore", "[ Undo finding 4 ]"]);
  });

  it("hides rows for findings covered by a deletion", () => {
    const covering = [
      fakeRule("cut", "suggestion", { start: 0, end: 16 }, [""]),
      fakeRule("inner", "flag", { start: 6, end: 10 }),
    ];
    const s = toggle(createState(TEXT, covering), "cut@0", 0);
    const rows = [...renderFindings(s, result(s), true).querySelectorAll("li")];
    expect(rows.map((li) => li.id)).toEqual(["finding-1"]);
  });

  it("renders a row for every finding in the example, named after its rule", () => {
    const s = createState(SAMPLE);
    const list = renderFindings(s, result(s), true);
    expect(list.querySelectorAll("li").length).toBe(s.analysis.findings.length);
    expect(list.querySelector("#finding-1 a.rule")?.textContent).toBe("Chatbot opener");
    const out = renderResult(result(s), s.analysis, true);
    expect(out.querySelector("#ref-1")?.getAttribute("aria-label")).toBe(
      "Finding 1: Chatbot opener",
    );
  });
});
