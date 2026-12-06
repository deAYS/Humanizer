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

  it("removes stacked openers by default and keeps closers, leaving no further fixes", () => {
    const text =
      "Great question! You're absolutely right. Here is the summary:\n\nThe bridge opened in 1932.\n\nI hope this helps! Would you like me to make it shorter?";
    const analysis = analyze(text, rules);
    const out = apply(analysis, defaultChoices(analysis)).text;
    // The preamble, sign-off and closer are only suggestions, so the default keeps them.
    expect(out).toBe(
      "Here is the summary:\n\nThe bridge opened in 1932.\n\nI hope this helps! Would you like me to make it shorter?",
    );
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
    for (const text of [
      "Here is the summary.\n\nWould you like me to make it shorter?",
      "Done.\n\nLet me know if you'd like me to expand this.",
      "The party is at 8. Let me know if you'd like more information about parking.",
      "I saw your note. Would you like me to rewrite the email to Sam?",
      "Here is the draft. Let me know if you'd like me to revise the draft before Friday.",
    ]) {
      expect(byDefault(text), text).toBe(text);
    }
    expect(
      acceptingAll("Here is the summary.\n\nWould you like me to make it shorter?", "chat-closer"),
    ).toBe("Here is the summary.");
    expect(
      acceptingAll("Done.\n\nLet me know if you'd like me to expand this.", "chat-closer"),
    ).toBe("Done.");
  });

  it("keeps answers, questions and offers in human dialogue", () => {
    const chat = ["chat-opener", "chat-preamble", "chat-closer", "chat-sign-off"].map(byId);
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
    const text = "Great question! Sure. Here is the plan:\n\nThe bridge opened in 1932.";
    const analysis = analyze(text, rules);
    expect(analysis.findings.map((f) => [f.ruleId, f.kind, f.excerpt])).toEqual([
      ["chat-opener", "fix", "Great question!"],
      ["chat-preamble", "suggestion", "Sure."],
      ["chat-preamble", "suggestion", "Here is the plan:"],
    ]);
    expect(byDefault(text)).toBe("Sure. Here is the plan:\n\nThe bridge opened in 1932.");
  });

  it("only suggests removing Certainly at the start of the text", () => {
    const text = "Certainly! I'll be there at six.";
    expect(byDefault(text)).toBe(text);
    const found = analyze(text, rules).findings.map((f) => [f.ruleId, f.kind, f.excerpt]);
    expect(found).toEqual([["chat-preamble", "suggestion", "Certainly!"]]);
    expect(acceptingAll(text, "chat-preamble")).toBe("I'll be there at six.");
  });

  it("only suggests removing Is there anything else, and only as the last sentence", () => {
    for (const text of [
      "The bridge opened in 1932. Is there anything else I can help with?",
      "Bring bread. Is there anything else?",
    ]) {
      expect(byDefault(text), text).toBe(text);
    }
    expect(acceptingAll("Bring bread. Is there anything else?", "chat-sign-off")).toBe(
      "Bring bread.",
    );
    const all = analyze("Bring bread. Is there anything else?", rules);
    expect(apply(all, acceptAll(all)).text).toBe("Bring bread.");
  });

  it("only suggests courtesy sign-offs, and only in the run at the very end", () => {
    const kept = "Let me know if you have any other questions.\n\nThe rent is due Monday.";
    expect(byDefault(kept)).toBe(kept);
    expect(analyze(kept, rules).findings).toEqual([]);

    const text = "Here you go.\n\nI hope this helps! Let me know if you have any other questions.";
    expect(byDefault(text)).toBe(text);
    const analysis = analyze(text, rules);
    expect(analysis.findings.map((f) => [f.ruleId, f.kind])).toEqual([
      ["chat-sign-off", "suggestion"],
      ["chat-sign-off", "suggestion"],
    ]);
    expect(apply(analysis, acceptAll(analysis)).text).toBe("Here you go.");
  });

  it("keeps Happy writing and offers that are not in the run at the end", () => {
    for (const text of [
      "Happy writing! The class starts at nine.",
      "Would you like me to make it shorter?\n\nThe bridge opened in 1932.",
      "Done.\n\nWould you like me to make it shorter?\n\n- a list item",
    ]) {
      expect(byDefault(text), text).toBe(text);
    }
    expect(byDefault("Done. Happy coding!")).toBe("Done. Happy coding!");
    expect(acceptingAll("Done. Happy coding!", "chat-closer")).toBe("Done.");
  });

  it("keeps an offer whose pronoun object goes on to someone else", () => {
    const text = "I can do it. Would you like me to explain it to Sam?";
    expect(byDefault(text)).toBe(text);
    expect(
      acceptingAll("I can do it. Would you like me to explain it in more detail?", "chat-closer"),
    ).toBe("I can do it.");
    for (const tail of ["", " further", " for you", " a bit more", " more clearly"]) {
      expect(
        acceptingAll(`Done. Would you like me to expand on this${tail}?`, "chat-closer"),
        tail,
      ).toBe("Done.");
    }
  });

  it("leaves indented code unchanged when everything is accepted", () => {
    for (const text of [
      "Run this:\n\n    As an AI language model, I cannot run code.",
      "Text.\n\n    I hope this helps!",
    ]) {
      const analysis = analyze(text, rules);
      expect(apply(analysis, acceptAll(analysis)).text, text).toBe(text);
    }
  });

  it("offers the dash replacement that reads correctly first", () => {
    const cases: [string, string][] = [
      [
        `Every team is different ${EM_DASH} what works for one may not work for another.`,
        "Every team is different. What works for one may not work for another.",
      ],
      [`The bridge is old ${EM_DASH} it opened in 1932.`, "The bridge is old. It opened in 1932."],
      [
        `The plan has one flaw ${EM_DASH} the budget does not cover repairs.`,
        "The plan has one flaw. The budget does not cover repairs.",
      ],
      [`The bridge has one flaw ${EM_DASH} rust.`, "The bridge has one flaw: rust."],
      [`It needs one thing ${EM_DASH} a good map.`, "It needs one thing: a good map."],
      [`It is old ${EM_DASH} and still sound.`, "It is old, and still sound."],
      [`It is old${EM_DASH}but sound.`, "It is old, but sound."],
      [`The bridge ${EM_DASH} now closed ${EM_DASH} was red.`, "The bridge (now closed) was red."],
      [`The bridge${EM_DASH}now closed${EM_DASH}was red.`, "The bridge (now closed) was red."],
      [
        `It was late ${EM_DASH} we were tired ${EM_DASH} so we left.`,
        "It was late (we were tired) so we left.",
      ],
      [
        `The tool ${EM_DASH} it's free ${EM_DASH} works offline.`,
        "The tool (it's free) works offline.",
      ],
    ];
    for (const [text, expected] of cases) {
      expect(acceptingAll(text, "em-dash"), text).toBe(expected);
    }
    const pair = analyze(`The bridge ${EM_DASH} now closed ${EM_DASH} was red.`, [byId("em-dash")]);
    expect(pair.findings).toHaveLength(1);
    const commas = pair.findings.map((f) => ({ findingId: f.id, optionIndex: 1 }));
    expect(apply(pair, commas).text).toBe("The bridge, now closed, was red.");
    const tool = analyze(`The tool ${EM_DASH} it's free ${EM_DASH} works offline.`, [
      byId("em-dash"),
    ]);
    expect(tool.findings).toHaveLength(1);
    expect(
      apply(
        tool,
        tool.findings.map((f) => ({ findingId: f.id, optionIndex: 1 })),
      ).text,
    ).toBe("The tool, it's free, works offline.");
  });

  it("reports dashes singly when the pair surrounds inline code", () => {
    for (const [text, code] of [
      [`The tool ${EM_DASH} run \`x ${EM_DASH} y\` now ${EM_DASH} works.`, `\`x ${EM_DASH} y\``],
      [`The tool ${EM_DASH} see \`code\` here ${EM_DASH} works.`, "`code`"],
    ] as const) {
      const analysis = analyze(text, [byId("em-dash")]);
      expect(analysis.findings, text).toHaveLength(2);
      const codeStart = text.indexOf(code);
      for (const f of analysis.findings) {
        const inCode = f.span.start >= codeStart && f.span.start < codeStart + code.length;
        expect(inCode, text).toBe(false);
      }
      expect(acceptingAll(text, "em-dash"), text).toContain(code);
    }
  });

  it("does not cut a trailing -ing clause joined to a main clause by a conjunction", () => {
    for (const text of [
      "The mill opened in 1932, highlighting growth so the city built a second one.",
      "The mill opened in 1932, highlighting growth yet nobody came.",
      "The mill opened in 1932, highlighting growth because the town was rich.",
      "The mill opened in 1932, reflecting a trend which the city welcomed.",
    ]) {
      expect(analyze(text, [byId("superficial-ing")]).findings, text).toEqual([]);
    }
    expect(
      acceptingAll("The mill opened in 1932, reflecting demand or a trend.", "superficial-ing"),
    ).toBe("The mill opened in 1932.");
  });

  it("keeps mixed-case words as they are when accepting a removal", () => {
    const cases: [string, string][] = [
      ["Additionally, eBay grew.", "eBay grew."],
      ["Additionally, iPhone sales rose.", "iPhone sales rose."],
    ];
    for (const [text, expected] of cases) {
      const analysis = analyze(text, rules);
      expect(apply(analysis, acceptAll(analysis)).text, text).toBe(expected);
    }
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
