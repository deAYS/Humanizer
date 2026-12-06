import { describe, expect, it } from "vitest";
import type { Draft, FindingKind, Option, Rule, TextModel } from "../src/core/index.ts";
import {
  acceptAll,
  analyze,
  apply,
  defaultChoices,
  removeSentence,
  removeSpan,
  replaceSpan,
} from "../src/core/index.ts";

function fakeRule(
  id: string,
  kind: FindingKind,
  detect: (model: TextModel) => Draft[],
  extra: Partial<Rule> = {},
): Rule {
  return {
    id,
    name: `Rule ${id}`,
    category: "filler",
    kind,
    signal: "strong",
    summary: "A test rule.",
    why: "For tests.",
    examples: [],
    detect,
    ...extra,
  };
}

/** Reports every match of `re`; with a replacement, each draft gets one option that applies it. */
function regexRule(
  id: string,
  kind: FindingKind,
  re: RegExp,
  replacement?: string,
  extra: Partial<Rule> = {},
): Rule {
  return fakeRule(
    id,
    kind,
    (model) =>
      [...model.text.matchAll(re)].map((m) => {
        const span = { start: m.index, end: m.index + m[0].length };
        const draft: Draft = { span, message: `Matched ${m[0]}.` };
        if (replacement !== undefined) {
          draft.options = [
            { label: replacement || "remove", edit: replaceSpan(span, replacement) },
          ];
        }
        return draft;
      }),
    extra,
  );
}

/** A fix that removes every sentence starting with one of the given words. */
function sentenceRemover(...starts: string[]): Rule {
  return fakeRule("remove-sentence", "fix", (model) =>
    model.sentences
      .filter((s) => starts.some((w) => model.text.startsWith(w, s.start)))
      .map((s) => ({
        span: s,
        message: "Remove this sentence.",
        options: [{ label: "remove", edit: removeSentence(model, s) }],
      })),
  );
}

describe("analyze", () => {
  it("wraps drafts into findings with ruleId@start ids and dedupes repeats", () => {
    const rule = fakeRule("dup", "flag", () => [
      { span: { start: 4, end: 9 }, message: "One." },
      { span: { start: 4, end: 7 }, message: "Two." },
      { span: { start: 4, end: 9 }, message: "Three." },
      { span: { start: 0, end: 3 }, message: "Four." },
    ]);
    const { findings } = analyze("The quick fox.", [rule]);
    expect(findings.map((f) => f.id)).toEqual(["dup@0", "dup@4", "dup@4#2", "dup@4#3"]);
    expect(findings[1]).toEqual({
      id: "dup@4",
      ruleId: "dup",
      kind: "flag",
      signal: "strong",
      category: "filler",
      span: { start: 4, end: 9 },
      excerpt: "quick",
      message: "One.",
      options: [],
    });
  });

  it("discards a draft whose span crosses a protected span (Review Focus 5)", () => {
    const text = "It serves as `code` a guide.";
    const rule = regexRule("serves", "suggestion", /serves as `code` a/g, "is");
    expect(analyze(text, [rule]).findings).toEqual([]);
  });

  it("discards a draft whose option edit touches a protected span", () => {
    const text = "Use `x` now.";
    const rule = fakeRule("r", "fix", () => [
      {
        span: { start: 0, end: 3 },
        message: "Bad edit.",
        options: [{ label: "x", edit: replaceSpan({ start: 0, end: 6 }, "") }],
      },
    ]);
    expect(analyze(text, [rule]).findings).toEqual([]);
  });

  it("keeps drafts next to a protected span and drafts from a rule that reads protected text", () => {
    const text = "See https://a.b/c?utm_source=chatgpt.com now.";
    const before = regexRule("before", "flag", /See /g);
    const inside = regexRule("utm", "fix", /\?utm_source=chatgpt\.com/g, "", {
      readsProtected: true,
    });
    const blocked = regexRule("blocked", "fix", /\?utm_source=chatgpt\.com/g, "");
    const { findings } = analyze(text, [before, inside, blocked]);
    expect(findings.map((f) => f.ruleId)).toEqual(["before", "utm"]);
  });

  it("keeps a fenced block byte for byte when a rule matches inside it (Review Focus 1)", () => {
    const fence = "```\nCertainly! I hope this helps.\n```";
    const text = `Certainly! Here it is.\n\n${fence}\n`;
    const rule = regexRule("opener", "fix", /Certainly! /g, "");
    const analysis = analyze(text, [rule]);
    expect(analysis.findings).toHaveLength(1);
    expect(apply(analysis, defaultChoices(analysis)).text).toBe(`Here it is.\n\n${fence}\n`);
  });

  it("throws when a rule breaks the option count for its kind, naming the rule", () => {
    const option: Option = { label: "x", edit: replaceSpan({ start: 0, end: 1 }, "y") };
    const cases: [FindingKind, Option[] | undefined][] = [
      ["fix", undefined],
      ["fix", [option, option]],
      ["suggestion", []],
      ["flag", [option]],
    ];
    for (const [kind, options] of cases) {
      const draft: Draft = { span: { start: 0, end: 1 }, message: "m" };
      if (options) draft.options = options;
      const rule = fakeRule("broken-rule", kind, () => [draft]);
      expect(() => analyze("abc", [rule])).toThrow(/broken-rule/);
    }
  });

  it("throws when a span or edit falls outside the input", () => {
    const outside = fakeRule("outside", "flag", () => [
      { span: { start: 2, end: 9 }, message: "m" },
    ]);
    expect(() => analyze("abc", [outside])).toThrow(/outside/);
    const backwards = fakeRule("backwards", "fix", () => [
      {
        span: { start: 0, end: 1 },
        message: "m",
        options: [{ label: "x", edit: { start: 2, end: 1, replacement: "" } }],
      },
    ]);
    expect(() => analyze("abc", [backwards])).toThrow(/backwards/);
  });

  it("sorts by start, then fix before suggestion before flag", () => {
    const text = "alpha beta";
    const flag = regexRule("f", "flag", /alpha|beta/g);
    const suggestion = regexRule("s", "suggestion", /beta|alpha/g, "x");
    const fix = regexRule("x", "fix", /beta/g, "y");
    const { findings } = analyze(text, [flag, suggestion, fix]);
    expect(findings.map((f) => f.id)).toEqual(["s@0", "f@0", "x@6", "s@6", "f@6"]);
  });

  it("turns a fix inside quotes into a suggestion with the same option", () => {
    const text = 'Certainly! He wrote "Certainly! It works." and left.';
    const rule = regexRule("opener", "fix", /Certainly! /g, "");
    const { findings } = analyze(text, [rule]);
    expect(findings.map((f) => [f.id, f.kind])).toEqual([
      ["opener@0", "fix"],
      ["opener@21", "suggestion"],
    ]);
    expect(findings[1]?.options).toEqual([
      { label: "remove", edit: { start: 21, end: 32, replacement: "" } },
    ]);
  });

  it("finds nothing in empty or whitespace-only input", () => {
    const rules = [
      fakeRule("every-sentence", "flag", (m) =>
        m.sentences.map((s) => ({ span: s, message: "m" })),
      ),
      regexRule("words", "suggestion", /\w+/g, "x"),
    ];
    for (const text of ["", "   ", " \n\t \r\n\r\n "]) {
      const analysis = analyze(text, rules);
      expect(analysis.findings).toEqual([]);
      expect(apply(analysis, acceptAll(analysis)).text).toBe(text);
    }
  });

  it("keeps \\r\\n line endings after apply (Review Focus 2)", () => {
    const text = "Certainly! Here it is. Done.\r\n\r\nI hope this helps.\r\n\r\nThe end.\r\n";
    const analysis = analyze(text, [sentenceRemover("Certainly", "I hope")]);
    const { text: out } = apply(analysis, defaultChoices(analysis));
    expect(out).toBe("Here it is. Done.\r\n\r\nThe end.\r\n");
    expect(out.replaceAll("\r\n", "")).not.toMatch(/[\r\n]/);
  });

  it("leaves the input unchanged when a rule never matches", () => {
    const text = "# Title\r\n\r\nSome  text, with `code` and https://x.y.\n\n- item\n";
    const analysis = analyze(text, [regexRule("never", "fix", /zzz/g, "")]);
    expect(analysis.findings).toEqual([]);
    const result = apply(analysis, acceptAll(analysis));
    expect(result.text).toBe(text);
    expect(result.segments).toEqual([{ type: "same", text }]);
  });

  it("chooses every fix by default and every fix and suggestion with acceptAll", () => {
    const text = "one two three";
    const analysis = analyze(text, [
      regexRule("a", "fix", /one/g, "1"),
      regexRule("b", "suggestion", /two/g, "2"),
      regexRule("c", "flag", /three/g),
    ]);
    expect(defaultChoices(analysis)).toEqual([{ findingId: "a@0", optionIndex: 0 }]);
    expect(acceptAll(analysis)).toEqual([
      { findingId: "a@0", optionIndex: 0 },
      { findingId: "b@4", optionIndex: 0 },
    ]);
  });

  it("analyzes and applies 200 KB in under a second (Review Focus 3)", () => {
    const chunk =
      "Certainly! Additionally, the `tool` serves as a guide, see https://a.b/c. " +
      "It works well.\n\nI hope this helps.\n\n";
    const text = chunk.repeat(Math.ceil(200_000 / chunk.length));
    const rules = [
      sentenceRemover("I hope"),
      regexRule("opener", "fix", /Certainly! /g, ""),
      fakeRule("additionally", "suggestion", (m) =>
        [...m.text.matchAll(/Additionally, /g)].map((x) => {
          const span = { start: x.index, end: x.index + x[0].length };
          return {
            span,
            message: "m",
            options: [
              { label: "remove", edit: removeSpan(m.text, span, { capitalizeNext: true }) },
            ],
          };
        }),
      ),
      regexRule("serves", "suggestion", /serves as/g, "is"),
      regexRule("every-sentence", "flag", /It works well\./g),
    ];
    const t0 = performance.now();
    const analysis = analyze(text, rules);
    const result = apply(analysis, acceptAll(analysis));
    expect(performance.now() - t0).toBeLessThan(1000);
    expect(result.blocked).toEqual([]);
    expect(
      result.text.startsWith("The `tool` is a guide, see https://a.b/c. It works well.\n\n"),
    ).toBe(true);
    expect(result.text).not.toMatch(/I hope|Certainly|\n\n\n| {2}/);
  });
});
