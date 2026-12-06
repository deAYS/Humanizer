// @vitest-environment happy-dom
import { describe, expect, it } from "vitest";
import type { Draft, FindingKind, Rule, Signal, Span } from "../src/core/index.ts";
import { renderFindings, renderResult } from "../src/web/render.ts";
import { SAMPLE } from "../src/web/sample.ts";
import { acceptRuleSuggestions, createState, ignore, result, toggle } from "../src/web/state.ts";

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

/** A rule with several hits, each with its own message when one is given. */
function multiRule(
  id: string,
  kind: FindingKind,
  hits: { span: Span; message?: string; replacements?: string[] }[],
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
      return hits.map(({ span, message, replacements = [] }) => ({
        span,
        message: message ?? `${id} message`,
        options: replacements.map((r) => ({
          label: r || "remove",
          edit: { start: span.start, end: span.end, replacement: r },
        })),
      }));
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
    expect(out.textContent).toBe("alpha [1]betaB2[2] gamma[3] delta[4]");
  });

  it("wraps the words of open suggestions and flags, overlapping spans in one wrapper", () => {
    const s = createState(TEXT, rules);
    const out = renderResult(result(s), s.analysis, true);
    const hits = [...out.querySelectorAll("span.hit")];
    // sug-b (beta) and sug-c (ta gamma) overlap: one wrapper, both markers after it in order.
    expect(hits.map((h) => h.textContent)).toEqual(["beta gamma", "delta"]);
    expect(hits.map((h) => (h as HTMLElement).dataset.ids)).toEqual([
      "sug-b@6 sug-c@8",
      "flag-d@17",
    ]);
    expect(out.textContent).toBe("alpha [1]beta gamma[2][3] delta[4]");
    expect(hits[0]?.querySelector("a.ref")).toBeNull();
  });

  it("does not wrap accepted or ignored findings, and keeps a deletion whole", () => {
    const s = ignore(toggle(createState(TEXT, rules), "sug-b@6", 1), "flag-d@17");
    const out = renderResult(result(s), s.analysis, true, s.ignored);
    const hits = [...out.querySelectorAll("span.hit")];
    // sug-c is blocked and starts inside the deleted "beta": the wrapper takes the whole change.
    expect(hits.map((h) => (h as HTMLElement).dataset.ids)).toEqual(["sug-c@8"]);
    expect(hits[0]?.querySelector("del")?.textContent).toBe("beta");
    expect([...out.querySelectorAll("del")].map((d) => d.textContent)).toEqual(["alpha ", "beta"]);
    expect(out.textContent).toBe("alpha [1]betaB2[2] gamma[3] delta[4]");
  });

  it("orders markers that land at one place by number", () => {
    const s = createState(SAMPLE);
    const out = renderResult(result(s), s.analysis, true);
    expect(out.textContent).toContain("Additionally,[20][21] a clear agenda");
    expect(out.textContent).toContain("serves as a testament to[3][4] how much");
  });

  it("shows the clean text and nothing else when changes are off", () => {
    const s = toggle(createState(TEXT, rules), "sug-b@6", 1);
    const out = renderResult(result(s), s.analysis, false);
    expect(out.textContent).toBe(result(s).text);
    expect(out.querySelector("del, ins, a")).toBeNull();
    // The open findings' words keep their underline, so the text still says what to look at.
    expect([...out.querySelectorAll("span.hit")].map((h) => h.textContent)).toEqual([
      "B2 gamma",
      "delta",
    ]);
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
    const suggestionRows = [
      ...(list.querySelectorAll("section")[1]?.querySelectorAll("li.finding") ?? []),
    ];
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
    expect(row.querySelector(".excerpt")?.textContent).toBe('"beta"');
    const block = row.closest(".rule-block") as HTMLElement;
    const link = block.querySelector('a[href="/Humanizer/rules/sug-b/"]');
    expect(link?.textContent).toBe("sug-b");
    expect(block.textContent).toContain("sug-b message");
    expect(block.querySelector(".weak")?.textContent).toBe("weak signal");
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
    const rows = [...renderFindings(s, result(s), true).querySelectorAll("li.finding")];
    expect(rows.map((li) => li.id)).toEqual(["finding-1"]);
  });

  it("renders a row for every finding in the example, named after its rule", () => {
    const s = createState(SAMPLE);
    const list = renderFindings(s, result(s), true);
    expect(list.querySelectorAll("li.finding").length).toBe(s.analysis.findings.length);
    const first = list.querySelector("#finding-1")?.closest(".rule-block");
    expect(first?.querySelector("a.rule")?.textContent).toBe("Chatbot opener");
    const out = renderResult(result(s), s.analysis, true);
    expect(out.querySelector("#ref-1")?.getAttribute("aria-label")).toBe(
      "Finding 1: Chatbot opener",
    );
  });
});

describe("renderFindings, grouped by rule", () => {
  //            0         1         2         3         4
  //            0123456789012345678901234567890123456789012345
  const LONG = "one two three four five six seven eight nine";
  const grouped = [
    multiRule(
      "emo",
      "suggestion",
      [
        { span: { start: 0, end: 3 }, replacements: [""] },
        { span: { start: 14, end: 18 }, replacements: [""] },
        { span: { start: 34, end: 39 }, replacements: [""] },
      ],
      "weak",
    ),
    multiRule("voc", "suggestion", [
      { span: { start: 4, end: 7 }, message: "two is overused.", replacements: ["2"] },
      { span: { start: 24, end: 27 }, message: "six is overused.", replacements: ["6"] },
    ]),
    multiRule("clu", "flag", [
      { span: { start: 8, end: 13 }, message: "three is near six." },
      { span: { start: 28, end: 33 }, message: "seven is near six." },
    ]),
  ];
  const blocksOf = (section: Element | undefined) =>
    [...(section?.querySelectorAll(":scope > ul > li.rule-block") ?? [])] as HTMLElement[];

  it("shows one block per rule, ordered strong first, then by first number", () => {
    const s = createState(LONG, grouped);
    const list = renderFindings(s, result(s), true);
    const [suggestions, flags] = [...list.querySelectorAll("section")];
    const blocks = blocksOf(suggestions);
    expect(blocks.map((b) => b.querySelector("a.rule")?.textContent)).toEqual(["voc", "emo"]);
    expect(blocks.map((b) => [...b.querySelectorAll("li.finding")].map((li) => li.id))).toEqual([
      ["finding-2", "finding-5"],
      ["finding-1", "finding-4", "finding-7"],
    ]);
    expect(blocksOf(flags).length).toBe(1);
    // The rule name and the weak label appear once per block.
    expect(blocks[1]?.querySelectorAll("a.rule, .weak").length).toBe(2);
  });

  it("states a shared message once and different messages per item", () => {
    const s = createState(LONG, grouped);
    const list = renderFindings(s, result(s), true);
    const emo = list.querySelector("#finding-1")?.closest(".rule-block") as HTMLElement;
    expect([...emo.querySelectorAll(".message")].map((m) => m.textContent)).toEqual([
      "emo message",
    ]);
    expect(emo.querySelector("li.finding .message")).toBeNull();
    const clu = list.querySelector("#finding-3")?.closest(".rule-block") as HTMLElement;
    expect([...clu.querySelectorAll("li.finding .message")].map((m) => m.textContent)).toEqual([
      "three is near six.",
      "seven is near six.",
    ]);
  });

  it("gives each item its number, excerpt and own buttons", () => {
    const s = createState(LONG, grouped);
    const item = renderFindings(s, result(s), true).querySelector("#finding-4") as HTMLElement;
    expect(item.querySelector("a.num")?.getAttribute("href")).toBe("#ref-4");
    expect(item.querySelector(".excerpt")?.textContent).toBe('"four"');
    expect([...item.querySelectorAll("button")].map(spokenText)).toEqual([
      "Accept: remove (finding 4)",
      "Ignore finding 4",
    ]);
  });

  it("offers Accept all for a rule with two or more open suggestions", () => {
    const s = createState(LONG, grouped);
    const list = renderFindings(s, result(s), true);
    const buttons = [
      ...list.querySelectorAll<HTMLButtonElement>('button[data-action="accept-rule"]'),
    ];
    expect(buttons.map((b) => b.textContent)).toEqual([
      "[ Accept all 2 voc suggestions ]",
      "[ Accept all 3 emo suggestions ]",
    ]);
    expect(buttons.map(spokenText)).toEqual([
      "Accept all 2 voc suggestions",
      "Accept all 3 emo suggestions",
    ]);
    expect(buttons[1]?.dataset.rule).toBe("emo");
    // The visible label is "[ Accept all 3 ]"; the rule name is for screen readers.
    const visible = buttons[1]?.cloneNode(true) as HTMLElement;
    for (const hidden of visible.querySelectorAll(".sr-only")) hidden.remove();
    expect(visible.textContent).toBe("[ Accept all 3 ]");

    const one = toggle(s, "emo@0", 0);
    const after = renderFindings(one, result(one), true);
    const emo = after.querySelector("#finding-1")?.closest(".rule-block") as HTMLElement;
    expect(spokenText(emo.querySelector('button[data-action="accept-rule"]') as Element)).toBe(
      "Accept all 2 emo suggestions",
    );

    const done = acceptRuleSuggestions(s, "emo");
    const rest = renderFindings(done, result(done), true);
    const emoDone = rest.querySelector("#finding-1")?.closest(".rule-block") as HTMLElement;
    expect(emoDone.querySelector('button[data-action="accept-rule"]')).toBeNull();
  });

  it("groups the example: one block per rule, every finding still listed", () => {
    const s = createState(SAMPLE);
    const list = renderFindings(s, result(s), true);
    expect(list.querySelectorAll("li.finding").length).toBe(25);
    const emoji = [...list.querySelectorAll<HTMLElement>("li.rule-block")].find(
      (b) => b.querySelector("a.rule")?.textContent === "Emoji marker",
    ) as HTMLElement;
    expect(emoji.querySelectorAll("li.finding").length).toBe(3);
    expect(emoji.querySelectorAll(".message").length).toBe(1);
    expect(spokenText(emoji.querySelector('button[data-action="accept-rule"]') as Element)).toBe(
      "Accept all 3 Emoji marker suggestions",
    );
    const cluster = [...list.querySelectorAll<HTMLElement>("li.rule-block")].filter(
      (b) => b.querySelector("a.rule")?.textContent === "AI vocabulary cluster",
    );
    expect(cluster.length).toBe(1);
  });
});
