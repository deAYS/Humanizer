import { describe, expect, it } from "vitest";
import type { Rule } from "../src/core/index.ts";
import { acceptAll, analyze, apply } from "../src/core/index.ts";
import { type PhrasePattern, phraseRule } from "../src/rules/phrase.ts";

function rule(patterns: PhrasePattern[], extra: Partial<Omit<Rule, "detect">> = {}): Rule {
  return phraseRule(
    {
      id: "test",
      name: "Test",
      category: "filler",
      kind: "suggestion",
      signal: "strong",
      summary: "A test rule.",
      why: "For tests.",
      examples: [],
      ...extra,
    },
    patterns,
  );
}

function run(r: Rule, text: string): string {
  const analysis = analyze(text, [r]);
  return apply(analysis, acceptAll(analysis)).text;
}

function excerpts(r: Rule, text: string): string[] {
  return analyze(text, [r]).findings.map((f) => f.excerpt);
}

describe("phraseRule", () => {
  it("adds the g and i flags when they are missing", () => {
    const r = rule([{ re: /\bdelve\b/, options: [{ label: "dig", replacement: "dig" }] }]);
    expect(excerpts(r, "Delve here, then DELVE there.")).toEqual(["Delve", "DELVE"]);
  });

  it("keeps a pattern case-sensitive when asked", () => {
    const r = rule([{ re: /\bINSERT_[A-Z_]+/, caseSensitive: true }], { kind: "flag" });
    expect(excerpts(r, "Send INSERT_NAME, not insert_name.")).toEqual(["INSERT_NAME"]);
  });

  it("skips capitalized matches unless they start a sentence before a lower-case word", () => {
    const r = rule([
      {
        re: /\bgarner\b/,
        options: [{ label: "gain", replacement: "gain" }],
        skipProperNouns: true,
      },
    ]);
    expect(
      excerpts(
        r,
        "Garner support. Jennifer Garner spoke. Garner, Texas. Garner Hall. We garner it.",
      ),
    ).toEqual(["Garner", "garner"]);
    expect(run(r, "Garner support. We garner it.")).toBe("Gain support. We gain it.");
  });

  it("rejects the sticky flag", () => {
    expect(() => rule([{ re: /x/y, remove: true }])).toThrow(/sticky/);
  });

  it("uses the summary as the message unless the pattern has its own", () => {
    const r = rule([
      { re: /\bfoo\b/, remove: true },
      { re: /\bbar\b/, remove: true, message: "Bar is wrong." },
    ]);
    const messages = analyze("foo bar", [r]).findings.map((f) => f.message);
    expect(messages).toEqual(["A test rule.", "Bar is wrong."]);
  });

  it("fills in $1 to $9 from the match", () => {
    const r = rule([
      {
        re: /\b(serves|stands) as (a|an|the)\b/,
        options: [{ label: "is", replacement: "is $2" }],
      },
    ]);
    expect(run(r, "It serves as an anchor.")).toBe("It is an anchor.");
    expect(run(r, "It stands as the last one.")).toBe("It is the last one.");
  });

  it("gives the replacement an initial capital when the match has one", () => {
    const r = rule([
      { re: /\bserves as (a|an|the)\b/, options: [{ label: "is", replacement: "is $1" }] },
    ]);
    expect(run(r, "Serves as a guide.")).toBe("Is a guide.");
    expect(run(r, "This serves as a guide.")).toBe("This is a guide.");
  });

  it("only accepts sentence starts when sentenceStart is set", () => {
    const r = rule([{ re: /\bAdditionally,/, remove: true, sentenceStart: true }]);
    expect(excerpts(r, "Additionally, it rose. It fell, additionally, at night.")).toEqual([
      "Additionally,",
    ]);
    expect(excerpts(r, "It fell. Additionally, it rose.")).toEqual(["Additionally,"]);
    expect(excerpts(r, '"Additionally, it rose."')).toEqual(["Additionally,"]);
    expect(excerpts(r, "- Additionally, it rose.")).toEqual(["Additionally,"]);
  });

  it("only accepts paragraph starts when paragraphStart is set", () => {
    const r = rule([{ re: /\bOverall,/, remove: true, paragraphStart: true }]);
    expect(excerpts(r, "Overall, fine. Overall, fine.\n\nOverall, good.")).toEqual([
      "Overall,",
      "Overall,",
    ]);
    expect(analyze("Overall, fine. Overall, fine.", [r]).findings.map((f) => f.span.start)).toEqual(
      [0],
    );
  });

  it("removes a phrase with its space and capitalizes what follows", () => {
    const r = rule([
      { re: /\bAdditionally,/, remove: true, capitalizeNext: true, sentenceStart: true },
    ]);
    expect(run(r, "Additionally, the rate rose.")).toBe("The rate rose.");
    expect(run(r, "It fell. Additionally, it rose.")).toBe("It fell. It rose.");
    expect(run(r, '"Additionally, it rose."')).toBe('"It rose."');
    expect(run(r, "(Additionally, it rose.)")).toBe("(It rose.)");
  });

  it("puts the remove option first, labelled remove", () => {
    const r = rule([
      {
        re: /\bAdditionally,/,
        remove: true,
        capitalizeNext: true,
        sentenceStart: true,
        options: [{ label: "Also,", replacement: "also," }],
      },
    ]);
    const [finding] = analyze("Additionally, it rose.", [r]).findings;
    expect(finding?.options.map((o) => o.label)).toEqual(["remove", "Also,"]);
    expect(finding?.options[0]?.edit.capitalizeNext).toBe(true);
    expect(finding?.options[1]?.edit).toEqual({ start: 0, end: 13, replacement: "Also," });
  });

  it("sets capitalizeNext on one option only when that option asks for it", () => {
    const r = rule([
      {
        re: / \u2014 /,
        options: [
          { label: "comma", replacement: ", " },
          { label: "period", replacement: ". ", capitalizeNext: true },
        ],
      },
    ]);
    const [finding] = analyze("one \u2014 two", [r]).findings;
    expect(finding?.options[0]?.edit.capitalizeNext).toBeUndefined();
    expect(finding?.options[1]?.edit.capitalizeNext).toBe(true);
  });

  it("reports flags without options", () => {
    const r = rule([{ re: /\bfocal point\b/ }], { kind: "flag" });
    const [finding] = analyze("The focal point.", [r]).findings;
    expect(finding?.options).toEqual([]);
  });

  it("drops a match that overlaps an earlier pattern's match", () => {
    const r = rule([{ re: /\bstands as a testament\b/ }, { re: /\ba testament\b/ }], {
      kind: "flag",
    });
    expect(excerpts(r, "It stands as a testament. It is a testament.")).toEqual([
      "stands as a testament",
      "a testament",
    ]);
  });

  it("checks the option count against the rule kind", () => {
    expect(() => rule([{ re: /x/, remove: true }], { kind: "flag" })).toThrow(/flag/);
    expect(() => rule([{ re: /x/ }], { kind: "suggestion" })).toThrow(/suggestion/);
    expect(() =>
      rule([{ re: /x/, remove: true, options: [{ label: "y", replacement: "y" }] }], {
        kind: "fix",
      }),
    ).toThrow(/fix/);
  });

  it("returns a new regex state on every run", () => {
    const r = rule([{ re: /\bfoo\b/g, remove: true }]);
    expect(excerpts(r, "foo foo")).toEqual(["foo", "foo"]);
    expect(excerpts(r, "foo foo")).toEqual(["foo", "foo"]);
  });
});
