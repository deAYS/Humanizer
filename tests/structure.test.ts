import { describe, expect, it } from "vitest";
import type { Finding, Rule } from "../src/core/index.ts";
import { acceptAll, analyze, apply } from "../src/core/index.ts";
import { rules } from "../src/rules/index.ts";
import { AI_VOCABULARY_WORDS, aiVocabulary, aiVocabularyWord } from "../src/rules/vocabulary.ts";

const byId = (id: string): Rule => {
  const rule = rules.find((r) => r.id === id);
  if (!rule) throw new Error(`No rule ${id}`);
  return rule;
};

function findings(id: string, text: string): Finding[] {
  return analyze(text, [byId(id)]).findings;
}

function excerpts(id: string, text: string): string[] {
  return findings(id, text).map((f) => f.excerpt);
}

function acceptingAll(id: string, text: string): string {
  const analysis = analyze(text, [byId(id)]);
  return apply(analysis, acceptAll(analysis)).text;
}

describe("rule-of-three", () => {
  it("ignores a single list of three", () => {
    expect(excerpts("rule-of-three", "The town has a harbour, a castle and a church.")).toEqual([]);
  });

  it("flags every list of three once the text has two, and says how many", () => {
    const text =
      "The town has a harbour, a castle and a church. Visitors praise its food, people, and history.";
    const found = findings("rule-of-three", text);
    expect(found.map((f) => f.excerpt)).toEqual([
      "a harbour, a castle and a church",
      "food, people, and history",
    ]);
    for (const f of found) expect(f.message).toContain("2");
  });

  it("counts lists across paragraphs and reports the total", () => {
    const text =
      "It is fast, cheap and reliable.\n\nWe saw ducks, geese and swans.\n\nRed, blue and green.";
    const found = findings("rule-of-three", text);
    expect(found).toHaveLength(3);
    for (const f of found) expect(f.message).toContain("3");
  });

  it("does not count lists of two or four items", () => {
    const text =
      "We bought salt, pepper, oil and vinegar. We bought bread and milk. It is fast, cheap and reliable.";
    expect(excerpts("rule-of-three", text)).toEqual([]);
  });

  it("does not count items longer than four words", () => {
    const text =
      "It is fast, cheap and reliable. We met the mayor, the man who built the old bridge last year and his wife.";
    expect(excerpts("rule-of-three", text)).toEqual([]);
  });

  it("does not count fixed phrases", () => {
    const text =
      "The flag is red, white and blue. We watched The Good, the Bad and the Ugly. It is fast, cheap and reliable.";
    expect(excerpts("rule-of-three", text)).toEqual([]);
  });

  it("does not count lists inside code", () => {
    const text = "Set `a, b and c` here. It is fast, cheap and reliable.";
    expect(excerpts("rule-of-three", text)).toEqual([]);
  });
});

describe("rule-of-three false positives", () => {
  it("ignores ordinary sentences without a list", () => {
    const texts = [
      "Last spring, my wife and I drove to Maine. On the way, the kids and the dog slept in the back. When we arrived, it was cold and wet.",
      "Thanks, I got the files and the notes. For now, the budget and timeline look fine.",
      "However, the team and the coach agreed. If it rains, we stay and read. Yes, I know and agree.",
    ];
    for (const text of texts) expect(excerpts("rule-of-three", text)).toEqual([]);
  });

  it("still flags real lists", () => {
    expect(
      excerpts(
        "rule-of-three",
        "We value speed, clarity, and trust. The plan is simple, fast and cheap.",
      ),
    ).toEqual(["speed, clarity, and trust", "simple, fast and cheap"]);
  });

  it("lets the last item run longer than the middle one", () => {
    expect(
      excerpts(
        "rule-of-three",
        "The culture is built on trust, clarity, and consistent feedback. The plan is simple, fast and cheap.",
      ),
    ).toEqual(["trust, clarity, and consistent feedback", "simple, fast and cheap"]);
  });
});

describe("vocabulary-cluster", () => {
  it("flags three distinct words within three consecutive sentences", () => {
    const text = "The plan is robust. It was a crucial step. The city is vibrant.";
    expect(excerpts("vocabulary-cluster", text)).toEqual(["robust", "crucial", "vibrant"]);
  });

  it("ignores the same words when they are four sentences apart", () => {
    const text = "The plan is robust. It was a crucial step. We left. We ate. The city is vibrant.";
    expect(excerpts("vocabulary-cluster", text)).toEqual([]);
  });

  it("flags every word in each window that has enough hits", () => {
    const text =
      "The plan is robust. It was a crucial step. We left early. The city is vibrant. It has an intricate past. Its parks are valuable.";
    // Only sentences 4 to 6 hold three distinct words between them.
    expect(excerpts("vocabulary-cluster", text)).toEqual(["vibrant", "intricate", "valuable"]);
  });

  it("counts distinct words, not repeats of one word", () => {
    const text = "The plan is robust. The road is robust. The bridge is robust and crucial.";
    expect(excerpts("vocabulary-cluster", text)).toEqual([]);
  });

  it("reports a word once even when several windows contain it", () => {
    const text = "It is robust. It is crucial. It is vibrant. It is intricate.";
    const found = excerpts("vocabulary-cluster", text);
    expect(found).toEqual(["robust", "crucial", "vibrant", "intricate"]);
  });

  it("works on a text shorter than three sentences", () => {
    expect(excerpts("vocabulary-cluster", "A robust, vibrant and crucial plan.")).toEqual([
      "robust",
      "vibrant",
      "crucial",
    ]);
    expect(excerpts("vocabulary-cluster", "A robust and vibrant plan.")).toEqual([]);
  });

  it("counts ai-vocabulary words without reporting them a second time", () => {
    const text = "We delve into the data. The method is robust. The result is crucial.";
    const found = findings("vocabulary-cluster", text);
    expect(found.map((f) => f.excerpt)).toEqual(["robust", "crucial"]);
    expect(found[0]?.message).toBe(
      '"robust" appears close to "delve" and "crucial", all words that chatbots overuse.',
    );
  });

  it("does not count words the ai-vocabulary rule leaves alone", () => {
    const text = "Jennifer Garner spoke. The method is robust. The result is crucial.";
    expect(excerpts("vocabulary-cluster", text)).toEqual([]);
  });

  it("does not count the noun underscore", () => {
    const text = "Use an underscore in names. The robust plan is crucial.";
    expect(excerpts("vocabulary-cluster", text)).toEqual([]);
    const verb = "It underscores the robust plan. That is crucial.";
    expect(excerpts("vocabulary-cluster", verb)).toEqual(["underscores", "robust", "crucial"]);
  });

  it("matches the listed forms of highlight and underscore only", () => {
    const text = "It highlighted the robust plan and is underscoring a crucial point.";
    expect(excerpts("vocabulary-cluster", text)).toEqual([
      "highlighted",
      "robust",
      "underscoring",
      "crucial",
    ]);
    expect(excerpts("vocabulary-cluster", "The highlight was a robust, crucial plan.")).toEqual([]);
  });

  it("does not count words inside code", () => {
    const text = "Run `robust --crucial` now. The city is vibrant and intricate.";
    expect(excerpts("vocabulary-cluster", text)).toEqual([]);
  });

  it("names a label for every word the ai-vocabulary rule reports", () => {
    for (const ex of aiVocabulary.examples) {
      for (const f of analyze(ex.input, [aiVocabulary]).findings) {
        const word = aiVocabularyWord(f.excerpt);
        expect(word, f.excerpt).toBeDefined();
        expect(AI_VOCABULARY_WORDS.map((w) => w.word)).toContain(word);
      }
    }
  });
});

describe("bold-overuse", () => {
  it("leaves one bold phrase in a paragraph alone", () => {
    expect(excerpts("bold-overuse", "Only **one** word.\n\nAnd **another** here.")).toEqual([]);
  });

  it("ignores bold in headings and code", () => {
    expect(excerpts("bold-overuse", "## **A** and **B**\n\nUse `**a** **b**` here.")).toEqual([]);
  });

  it("flags a bold label before a colon in a list item", () => {
    expect(excerpts("bold-overuse", "- **Speed:** it is fast\n- The **main** road")).toEqual([
      "**Speed:**",
    ]);
  });

  it("keeps the italics of bold italic text", () => {
    expect(acceptingAll("bold-overuse", "It is ***very*** **old**.")).toBe("It is *very* old.");
  });
});

describe("bold-overuse dunder identifiers", () => {
  it("leaves dunder names alone", () => {
    expect(excerpts("bold-overuse", "The __init__ method and the __repr__ method.")).toEqual([]);
    expect(excerpts("bold-overuse", "Python's __init__.py and __main__.py files.")).toEqual([]);
    expect(excerpts("bold-overuse", "- __init__: constructor")).toEqual([]);
  });
});

describe("title-case-heading", () => {
  it("skips acronyms and short words", () => {
    expect(excerpts("title-case-heading", "## NASA And ESA Plan Missions")).toEqual([
      "NASA And ESA Plan Missions",
    ]);
    expect(excerpts("title-case-heading", "## NASA AND ESA IN ORBIT")).toEqual([]);
    expect(excerpts("title-case-heading", "## The Day Of The Cat")).toEqual([]);
  });
});

describe("emoji-marker", () => {
  it("leaves emoji inside a sentence and a bare emoji item alone", () => {
    expect(excerpts("emoji-marker", "- Ship it 🚀\n- ✅\n\n🚀 Launch day.")).toEqual([]);
  });

  it("removes an emoji with a variation selector, joiner or keycap", () => {
    expect(acceptingAll("emoji-marker", "## ⚠️ Warning\n\n- 👩‍💻 Code\n- 1️⃣ First")).toBe(
      "## Warning\n\n- Code\n- First",
    );
  });

  it("leaves symbols that show as text by default alone", () => {
    expect(excerpts("emoji-marker", "- ↔ Swap\n- © 2026 Acme\n- ™ Mark\n- 1. Step")).toEqual([]);
  });

  it("removes a subdivision flag whole, tag characters and space included", () => {
    const scotland = "\u{1F3F4}\u{E0067}\u{E0062}\u{E0073}\u{E0063}\u{E0074}\u{E007F}";
    const wales = "\u{1F3F4}\u{E0067}\u{E0062}\u{E0077}\u{E006C}\u{E0073}\u{E007F}";
    expect(acceptingAll("emoji-marker", `- ${scotland} Glasgow\n- ${wales} Cardiff`)).toBe(
      "- Glasgow\n- Cardiff",
    );
  });
});

describe("emoji and bold labels together", () => {
  const list = "- 🚀 **Set clear goals:** Define success.\n- ✅ **Track progress:** Check weekly.";

  it("finds a bold label after a leading emoji", () => {
    expect(excerpts("bold-overuse", list)).toEqual(["**Set clear goals:**", "**Track progress:**"]);
  });

  it("removes the emoji and the bold in one run, leaving nothing to find", () => {
    const analysis = analyze(list, rules);
    const out = apply(analysis, acceptAll(analysis)).text;
    expect(out).toBe("- Set clear goals: Define success.\n- Track progress: Check weekly.");
    const again = analyze(out, rules).findings.map((f) => f.ruleId);
    expect(again).not.toContain("bold-overuse");
    expect(again).not.toContain("emoji-marker");
  });
});
