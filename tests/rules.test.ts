import { describe, expect, it } from "vitest";
import { acceptAll, analyze, apply, defaultChoices } from "../src/core/index.ts";
import { rules } from "../src/rules/index.ts";

const EM_DASH = "—";

describe("rule set", () => {
  it("has unique kebab-case ids", () => {
    const ids = rules.map((r) => r.id);
    expect(new Set(ids).size).toBe(ids.length);
    for (const id of ids) expect(id).toMatch(/^[a-z]+(?:-[a-z]+)*$/);
  });

  it("gives every rule two or more examples, one of which must not match", () => {
    for (const rule of rules) {
      expect(rule.examples.length, rule.id).toBeGreaterThanOrEqual(2);
      for (const ex of rule.examples) {
        expect(ex.output !== undefined || ex.flagged !== undefined, rule.id).toBe(true);
      }
      const negative = rule.examples.some(
        (ex) => ex.flagged?.length === 0 || (ex.output !== undefined && ex.output === ex.input),
      );
      expect(negative, `${rule.id} needs an example that must not match`).toBe(true);
    }
  });

  it("writes summaries and explanations without em dashes", () => {
    for (const rule of rules) {
      expect(rule.summary, rule.id).not.toContain(EM_DASH);
      expect(rule.summary, rule.id).toMatch(/\.$/);
      expect(rule.name, rule.id).not.toContain(EM_DASH);
      expect(rule.why, rule.id).not.toContain(EM_DASH);
      expect(rule.why.length, rule.id).toBeGreaterThan(80);
    }
  });

  it("leaves a fenced code block byte for byte identical", () => {
    const text = "Intro.\n\n```\nCertainly! I hope this helps.\n```\n\nOutro.";
    const analysis = analyze(text, rules);
    expect(apply(analysis, acceptAll(analysis)).text).toBe(text);
  });

  it("removes stacked openers and closers by default, leaving no further fixes", () => {
    const text =
      "Great question! Certainly! Here is the summary:\n\nThe bridge opened in 1932.\n\nI hope this helps! Let me know if you have any other questions.";
    const analysis = analyze(text, rules);
    const out = apply(analysis, defaultChoices(analysis)).text;
    expect(out).toBe("The bridge opened in 1932.");
    expect(analyze(out, rules).findings.filter((f) => f.kind === "fix")).toEqual([]);
  });
});

for (const rule of rules) {
  describe(`${rule.id} examples`, () => {
    rule.examples.forEach((ex, i) => {
      it(`${i + 1}: ${JSON.stringify(ex.input).slice(0, 70)}`, () => {
        const analysis = analyze(ex.input, [rule]);
        for (const f of analysis.findings) {
          expect(f.message).not.toContain(EM_DASH);
          expect(f.message).toMatch(/\.$/);
        }
        if (ex.flagged !== undefined) {
          expect(analysis.findings.map((f) => f.excerpt)).toEqual(ex.flagged);
        }
        if (ex.output !== undefined) {
          const out = apply(analysis, acceptAll(analysis)).text;
          expect(out).toBe(ex.output);
          const again = analyze(out, [rule]);
          expect(again.findings.filter((f) => f.kind === "fix").map((f) => f.excerpt)).toEqual([]);
        }
      });
    });
  });
}
