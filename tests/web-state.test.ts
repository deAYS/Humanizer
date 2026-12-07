import { describe, expect, it } from "vitest";
import type { Draft, FindingKind, Rule, Span, TextModel } from "../src/core/index.ts";
import {
  acceptAllSuggestions,
  acceptRuleSuggestions,
  counts,
  createState,
  ignore,
  ignoreKey,
  numberFindings,
  pendingSuggestions,
  preIgnore,
  result,
  toggle,
} from "../src/web/state.ts";

/** A rule that reports fixed spans, each with one option per replacement. */
function fakeRule(
  id: string,
  kind: FindingKind,
  hits: { span: Span; replacements?: string[] }[],
): Rule {
  return {
    id,
    name: id,
    category: "filler",
    kind,
    signal: "strong",
    summary: `${id} summary`,
    why: "",
    examples: [],
    detect(_model: TextModel): Draft[] {
      return hits.map(({ span, replacements = [] }) => ({
        span,
        message: `${id} message`,
        options: replacements.map((r) => ({
          label: r || "remove",
          edit: { start: span.start, end: span.end, replacement: r },
        })),
      }));
    },
  };
}

//            0123456789012345678901234
const TEXT = "alpha beta gamma delta";
const rules = [
  fakeRule("fix-a", "fix", [{ span: { start: 0, end: 5 }, replacements: ["ALPHA"] }]),
  fakeRule("sug-b", "suggestion", [{ span: { start: 6, end: 10 }, replacements: ["B1", "B2"] }]),
  fakeRule("sug-c", "suggestion", [{ span: { start: 8, end: 16 }, replacements: ["C"] }]),
  fakeRule("flag-d", "flag", [{ span: { start: 17, end: 22 } }]),
];

describe("createState", () => {
  it("starts with every fix chosen and nothing else", () => {
    const s = createState(TEXT, rules);
    expect([...s.choices]).toEqual([["fix-a@0", 0]]);
    expect(s.ignored.size).toBe(0);
    expect(result(s).text).toBe("ALPHA beta gamma delta");
  });

  it("uses the real rule set by default", () => {
    const s = createState("Great question! The bridge opened in 1932.");
    expect(result(s).text).toBe("The bridge opened in 1932.");
  });
});

describe("numberFindings", () => {
  it("numbers findings by span start and keeps the numbers when choices change", () => {
    const s = createState(TEXT, rules);
    const before = numberFindings(s.analysis);
    expect([...before]).toEqual([
      ["fix-a@0", 1],
      ["sug-b@6", 2],
      ["sug-c@8", 3],
      ["flag-d@17", 4],
    ]);
    const after = toggle(toggle(s, "fix-a@0"), "sug-b@6", 1);
    expect([...numberFindings(after.analysis)]).toEqual([...before]);
  });
});

describe("toggle", () => {
  it("reverts a fix and applies it again", () => {
    const s = createState(TEXT, rules);
    const reverted = toggle(s, "fix-a@0");
    expect(reverted.choices.has("fix-a@0")).toBe(false);
    expect(result(reverted).text).toBe(TEXT);
    expect(toggle(reverted, "fix-a@0").choices.get("fix-a@0")).toBe(0);
  });

  it("accepts a suggestion with the chosen option, switches options and undoes", () => {
    const s = createState(TEXT, rules);
    const first = toggle(s, "sug-b@6", 1);
    expect(first.choices.get("sug-b@6")).toBe(1);
    expect(result(first).text).toBe("ALPHA B2 gamma delta");
    const switched = toggle(first, "sug-b@6", 0);
    expect(switched.choices.get("sug-b@6")).toBe(0);
    expect(toggle(switched, "sug-b@6", 0).choices.has("sug-b@6")).toBe(false);
  });

  it("does not change the state it was given", () => {
    const s = createState(TEXT, rules);
    toggle(s, "sug-b@6", 0);
    expect(s.choices.has("sug-b@6")).toBe(false);
  });

  it("rejects ids, options and flags that cannot be chosen", () => {
    const s = createState(TEXT, rules);
    expect(() => toggle(s, "nope@0")).toThrow(/nope@0/);
    expect(() => toggle(s, "sug-b@6", 5)).toThrow(/option 5/);
    expect(() => toggle(s, "flag-d@17")).toThrow(/no options/);
  });

  it("clears an ignore when the finding is accepted", () => {
    const s = toggle(ignore(createState(TEXT, rules), "sug-b@6"), "sug-b@6", 0);
    expect(s.ignored.has("sug-b@6")).toBe(false);
    expect(s.choices.get("sug-b@6")).toBe(0);
  });
});

describe("ignore", () => {
  it("toggles ignore and drops an accepted choice", () => {
    const accepted = toggle(createState(TEXT, rules), "sug-b@6", 0);
    const ignored = ignore(accepted, "sug-b@6");
    expect(ignored.ignored.has("sug-b@6")).toBe(true);
    expect(ignored.choices.has("sug-b@6")).toBe(false);
    expect(ignore(ignored, "sug-b@6").ignored.has("sug-b@6")).toBe(false);
    expect(ignore(ignored, "flag-d@17").ignored.has("flag-d@17")).toBe(true);
  });

  it("rejects unknown ids", () => {
    expect(() => ignore(createState(TEXT, rules), "nope@0")).toThrow(/nope@0/);
  });
});

describe("acceptAllSuggestions", () => {
  it("chooses the first option of each open suggestion and surfaces the conflict", () => {
    const s = acceptAllSuggestions(createState(TEXT, rules));
    expect(s.choices.get("sug-b@6")).toBe(0);
    expect(s.choices.get("sug-c@8")).toBe(0);
    const r = result(s);
    expect(r.applied).toEqual(["fix-a@0", "sug-b@6"]);
    expect(r.blocked).toEqual([{ findingId: "sug-c@8", by: "sug-b@6" }]);
  });

  it("keeps reverted fixes, picked options and ignored suggestions as they are", () => {
    let s = createState(TEXT, rules);
    s = toggle(s, "fix-a@0");
    s = toggle(s, "sug-b@6", 1);
    s = ignore(s, "sug-c@8");
    const all = acceptAllSuggestions(s);
    expect(all.choices.has("fix-a@0")).toBe(false);
    expect(all.choices.get("sug-b@6")).toBe(1);
    expect(all.choices.has("sug-c@8")).toBe(false);
  });

  it("skips suggestions hidden inside text a chosen edit removes", () => {
    const covering = [
      fakeRule("cut", "suggestion", [{ span: { start: 0, end: 16 }, replacements: [""] }]),
      fakeRule("inner", "suggestion", [{ span: { start: 6, end: 10 }, replacements: ["B"] }]),
    ];
    const s = toggle(createState(TEXT, covering), "cut@0", 0);
    expect(result(s).covered).toEqual(["inner@6"]);
    expect(acceptAllSuggestions(s).choices.has("inner@6")).toBe(false);
  });
});

describe("acceptRuleSuggestions", () => {
  const many = [
    fakeRule("emo", "suggestion", [
      { span: { start: 0, end: 5 }, replacements: ["", "x"] },
      { span: { start: 6, end: 10 }, replacements: [""] },
      { span: { start: 11, end: 16 }, replacements: [""] },
    ]),
    fakeRule("other", "suggestion", [{ span: { start: 17, end: 22 }, replacements: ["D"] }]),
  ];

  it("takes the first option of that rule's open suggestions and leaves other rules alone", () => {
    const s = acceptRuleSuggestions(createState(TEXT, many), "emo");
    expect([...s.choices]).toEqual([
      ["emo@0", 0],
      ["emo@6", 0],
      ["emo@11", 0],
    ]);
    expect(s.choices.has("other@17")).toBe(false);
    expect(result(s).text).toBe("delta");
  });

  it("keeps picked options and ignored findings of the same rule", () => {
    let s = createState(TEXT, many);
    s = toggle(s, "emo@0", 1);
    s = ignore(s, "emo@11");
    const all = acceptRuleSuggestions(s, "emo");
    expect(all.choices.get("emo@0")).toBe(1);
    expect(all.choices.get("emo@6")).toBe(0);
    expect(all.choices.has("emo@11")).toBe(false);
    expect(all.ignored.has("emo@11")).toBe(true);
  });

  it("returns the same state when the rule has nothing open", () => {
    const s = createState(TEXT, many);
    expect(acceptRuleSuggestions(s, "nope")).toBe(s);
  });
});

describe("counts and pendingSuggestions", () => {
  it("counts findings by kind, with accepted suggestions still under suggestions", () => {
    const s = createState(TEXT, rules);
    expect(counts(s, result(s))).toEqual({ fixed: 1, suggestions: 2, accepted: 0, review: 1 });
    expect(pendingSuggestions(s, result(s))).toEqual(["sug-b@6", "sug-c@8"]);

    const all = acceptAllSuggestions(s);
    // sug-c is blocked: chosen, but not in the output, so it is not counted as accepted.
    expect(counts(all, result(all))).toEqual({ fixed: 1, suggestions: 2, accepted: 1, review: 1 });
    expect(pendingSuggestions(all, result(all))).toEqual([]);

    const quiet = ignore(ignore(s, "flag-d@17"), "sug-c@8");
    expect(counts(quiet, result(quiet))).toEqual({
      fixed: 1,
      suggestions: 1,
      accepted: 0,
      review: 0,
    });

    // A fix that was undone is no longer counted as fixed.
    const undone = toggle(s, "fix-a@0");
    expect(counts(undone, result(undone)).fixed).toBe(0);
  });
});

describe("ignoreKey and preIgnore", () => {
  it("keys an ignore by rule and words, not by offset", () => {
    const s = createState(TEXT, rules);
    const flag = s.analysis.findings.find((f) => f.id === "flag-d@17");
    expect(flag && ignoreKey(flag)).toBe("flag-d delta");
  });

  it("ignores the same words again after the text moved, and drops their choice", () => {
    const keys = new Set([ignoreKey({ ruleId: "sug-b", excerpt: "beta" })]);
    // The same rule over the same words, now further along the text.
    const moved = [
      fakeRule("sug-b", "suggestion", [{ span: { start: 10, end: 14 }, replacements: ["B"] }]),
    ];
    const s = createState("new alpha beta gamma", moved);
    const again = preIgnore(s, keys);
    expect([...again.ignored]).toEqual(["sug-b@10"]);
    expect(again.choices.has("sug-b@10")).toBe(false);
  });

  it("returns the same state when no key matches", () => {
    const s = createState(TEXT, rules);
    expect(preIgnore(s, new Set(["nope x"]))).toBe(s);
  });
});
