import { describe, expect, it } from "vitest";
import type { Rule } from "../src/core/index.ts";
import { acceptAll, analyze, apply, defaultChoices } from "../src/core/index.ts";
import { rules } from "../src/rules/index.ts";

const EM_DASH = "\u2014";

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
    // "Here is the summary:" is only a suggestion, so the default keeps it.
    expect(out).toBe("Here is the summary:\n\nThe bridge opened in 1932.");
    expect(analyze(out, rules).findings.filter((f) => f.kind === "fix")).toEqual([]);
    expect(apply(analysis, acceptAll(analysis)).text).toBe("The bridge opened in 1932.");
  });
});

const byId = (id: string): Rule => {
  const rule = rules.find((r) => r.id === id);
  if (!rule) throw new Error(`No rule ${id}`);
  return rule;
};

/** The text after the default choices (fixes only) with every rule. */
function byDefault(text: string): string {
  const analysis = analyze(text, rules);
  return apply(analysis, defaultChoices(analysis)).text;
}

/** The text after accepting every fix and every suggestion's first option of one rule. */
function acceptingAll(text: string, id: string): string {
  const analysis = analyze(text, [byId(id)]);
  return apply(analysis, acceptAll(analysis)).text;
}

describe("review probes", () => {
  it("removes offers to rework the reply only at the end and only about the reply", () => {
    for (const text of [
      "I can do it. Would you like me to explain the rules to Sam?",
      "Let me know if you'd like me to explain it to your mother.\n\nSee you Friday.",
    ]) {
      expect(byDefault(text), text).toBe(text);
    }
    expect(byDefault("Here is the summary.\n\nWould you like me to make it shorter?")).toBe(
      "Here is the summary.",
    );
    expect(byDefault("Done.\n\nLet me know if you'd like me to expand this.")).toBe("Done.");
  });

  it("keeps answers, questions and offers in human dialogue", () => {
    const chat = [byId("chat-opener"), byId("chat-preamble"), byId("chat-closer")];
    for (const text of [
      "Can you come on Friday?\n\nSure.",
      "Will you forgive him?\n\nOf course.\n\nShe hugged him.",
      "Is there anything else?\n\nYes, the keys are under the mat.",
      "I can bring the map.\n\nWould you like me to draft the invite?",
      "Can you check it?\n\nCertainly. Great question! It is fine.",
    ]) {
      expect(byDefault(text), text).toBe(text);
      expect(analyze(text, chat).findings, text).toEqual([]);
    }
  });

  it("only suggests removing short answers and Here lines at the start of the text", () => {
    const text = "Certainly! Sure. Here is the plan:\n\nThe bridge opened in 1932.";
    const analysis = analyze(text, rules);
    expect(analysis.findings.map((f) => [f.ruleId, f.kind, f.excerpt])).toEqual([
      ["chat-opener", "fix", "Certainly!"],
      ["chat-preamble", "suggestion", "Sure."],
      ["chat-preamble", "suggestion", "Here is the plan:"],
    ]);
    expect(byDefault(text)).toBe("Sure. Here is the plan:\n\nThe bridge opened in 1932.");
  });

  it("removes Is there anything else only as the last sentence of the text", () => {
    expect(byDefault("The bridge opened in 1932. Is there anything else I can help with?")).toBe(
      "The bridge opened in 1932.",
    );
  });

  it("keeps a closing line that goes on to a real subject", () => {
    const text =
      "The rent is due Monday. Let me know if you have any other questions about the lease.";
    expect(byDefault(text)).toBe(text);
  });

  it("never cuts a main clause along with a trailing -ing clause", () => {
    for (const text of [
      "The bridge, reflecting light, glowed at night.",
      "The report, highlighting risks, urged caution.",
      "We tested every bolt, ensuring the bridge would not fall, but it fell.",
      "It opened, reflecting demand; prices rose.",
    ]) {
      expect(acceptingAll(text, "superficial-ing"), text).toBe(text);
    }
    expect(
      acceptingAll(
        "It opened in 1932, highlighting growth, and closed in 1990, reflecting decline.",
        "superficial-ing",
      ),
    ).toBe("It opened in 1932, highlighting growth, and closed in 1990.");
  });

  it("leaves proper nouns alone in ai-vocabulary", () => {
    expect(acceptingAll("Jennifer Garner garnered praise.", "ai-vocabulary")).toBe(
      "Jennifer Garner gained praise.",
    );
    for (const text of [
      "Garner, Texas.",
      "Pivotal Software was acquired.",
      "Showcase Cinemas opened.",
      "They met in Garner.",
    ]) {
      expect(acceptingAll(text, "ai-vocabulary"), text).toBe(text);
    }
    expect(acceptingAll("Pivotal changes came.", "ai-vocabulary")).toBe("Important changes came.");
  });

  it("offers a showcased replacement that fits participles and skips the noun", () => {
    expect(acceptingAll("The showcased paintings sold.", "ai-vocabulary")).toBe(
      "The displayed paintings sold.",
    );
    expect(acceptingAll("Art showcased at the fair sold well.", "ai-vocabulary")).toBe(
      "Art displayed at the fair sold well.",
    );
    expect(acceptingAll("The museum has long since showcased art.", "ai-vocabulary")).toBe(
      "The museum has long since displayed art.",
    );
    for (const text of ["Glass showcases line the hall.", "The annual showcase."]) {
      expect(acceptingAll(text, "ai-vocabulary"), text).toBe(text);
    }
    expect(acceptingAll("They want to showcase local art.", "ai-vocabulary")).toBe(
      "They want to show local art.",
    );
  });

  it("never offers are for the plural serve as", () => {
    for (const text of [
      "Let it serve as a lesson.",
      "It would also serve as a guide.",
      "I ask that he serve as the chair.",
      "These rules can serve as a guide.",
      "They'll serve as a guide.",
      "Let these old notes serve as a guide.",
      "Did they ever serve as a guide?",
      "We had them serve as the jury.",
      "We ask that they serve as the chair.",
      "The parks serve as a buffer.",
    ]) {
      expect(analyze(text, [byId("copula-avoidance")]).findings, text).toEqual([]);
    }
    expect(acceptingAll("The museum serves as a guide.", "copula-avoidance")).toBe(
      "The museum is a guide.",
    );
  });

  it("removes the comma after It is important to note that", () => {
    expect(
      acceptingAll("It is important to note that, in 1990, it rained.", "important-to-note"),
    ).toBe("In 1990, it rained.");
  });

  it("merges repeated tracking parameters into one edit", () => {
    for (const [text, expected] of [
      [
        "See https://x.com/a?utm_source=chatgpt.com&utm_source=openai now.",
        "See https://x.com/a now.",
      ],
      [
        "See https://x.com/a?utm_source=chatgpt.com&utm_source=openai&b=1 now.",
        "See https://x.com/a?b=1 now.",
      ],
      [
        "See https://x.com/a?b=1&utm_source=chatgpt.com&utm_source=openai#top now.",
        "See https://x.com/a?b=1#top now.",
      ],
    ] as const) {
      const analysis = analyze(text, rules);
      expect(analysis.findings.filter((f) => f.ruleId === "citation-artifact")).toHaveLength(1);
      const result = apply(analysis, defaultChoices(analysis));
      expect(result.blocked).toEqual([]);
      expect(result.text).toBe(expected);
      expect(analyze(result.text, rules).findings.filter((f) => f.kind === "fix")).toEqual([]);
    }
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
