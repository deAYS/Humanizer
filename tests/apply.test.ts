import { describe, expect, it } from "vitest";
import type { Analysis, Edit, Finding, FindingKind, Rule, Span } from "../src/core/index.ts";
import {
  acceptAll,
  analyze,
  apply,
  buildModel,
  matchCase,
  removeSentence,
  removeSpan,
  replaceSpan,
} from "../src/core/index.ts";

/** Builds a finding by hand; `edits` become its options. */
function finding(
  id: string,
  kind: FindingKind,
  text: string,
  span: Span,
  ...edits: Edit[]
): Finding {
  return {
    id,
    ruleId: id,
    kind,
    signal: "strong",
    category: "filler",
    span,
    excerpt: text.slice(span.start, span.end),
    message: "Test finding.",
    options: edits.map((edit, i) => ({ label: `option ${i}`, edit })),
  };
}

function spanOf(text: string, part: string, from = 0): Span {
  const start = text.indexOf(part, from);
  if (start === -1) throw new Error(`"${part}" is not in the text`);
  return { start, end: start + part.length };
}

function chooseAll(analysis: Analysis) {
  return analysis.findings
    .filter((f) => f.options.length > 0)
    .map((f) => ({ findingId: f.id, optionIndex: 0 }));
}

describe("apply", () => {
  it("turns a replacement into del and ins segments", () => {
    const text = "It serves as a guide.";
    const span = spanOf(text, "serves as");
    const analysis = {
      text,
      findings: [finding("s", "suggestion", text, span, replaceSpan(span, "is"))],
    };
    const result = apply(analysis, [{ findingId: "s", optionIndex: 0 }]);
    expect(result.text).toBe("It is a guide.");
    expect(result.segments).toEqual([
      { type: "same", text: "It " },
      { type: "del", text: "serves as", findingId: "s" },
      { type: "ins", text: "is", findingId: "s" },
      { type: "same", text: " a guide." },
    ]);
    expect(result.applied).toEqual(["s"]);
    expect(result.blocked).toEqual([]);
    expect(result.covered).toEqual([]);
  });

  it("applies the option the user picked", () => {
    const text = "a -- b";
    const span = spanOf(text, " -- ");
    const f = finding(
      "d",
      "suggestion",
      text,
      span,
      replaceSpan(span, ", "),
      replaceSpan(span, "; "),
    );
    expect(apply({ text, findings: [f] }, [{ findingId: "d", optionIndex: 1 }]).text).toBe("a; b");
  });

  it("reports the later of two overlapping choices as blocked by the earlier one", () => {
    const text = "It serves as a guide.";
    const first = spanOf(text, "serves as a");
    const second = spanOf(text, "as a guide");
    const analysis = {
      text,
      findings: [
        finding("one", "suggestion", text, first, replaceSpan(first, "is a")),
        finding("two", "suggestion", text, second, replaceSpan(second, "like a map")),
      ],
    };
    // Choice order does not matter, only position in the text.
    const result = apply(analysis, [
      { findingId: "two", optionIndex: 0 },
      { findingId: "one", optionIndex: 0 },
    ]);
    expect(result.text).toBe("It is a guide.");
    expect(result.applied).toEqual(["one"]);
    expect(result.blocked).toEqual([{ findingId: "two", by: "one" }]);
  });

  it("capitalizes after removing a sentence opener, and still applies a suggestion on the next word", () => {
    const text = "We met. Additionally, delve into the data.";
    const opener = spanOf(text, "Additionally, ");
    const delve = spanOf(text, "delve into");
    const analysis = {
      text,
      findings: [
        finding(
          "add",
          "suggestion",
          text,
          opener,
          removeSpan(text, opener, { capitalizeNext: true }),
        ),
        finding(
          "delve",
          "suggestion",
          text,
          delve,
          replaceSpan(delve, matchCase("delve", "explore")),
        ),
      ],
    };
    const onlyOpener = apply(analysis, [{ findingId: "add", optionIndex: 0 }]);
    expect(onlyOpener.text).toBe("We met. Delve into the data.");
    expect(onlyOpener.segments).toEqual([
      { type: "same", text: "We met. " },
      { type: "del", text: "Additionally, ", findingId: "add" },
      { type: "same", text: "Delve into the data." },
    ]);
    const both = apply(analysis, acceptAll(analysis));
    expect(both.text).toBe("We met. Explore the data.");
    expect(both.applied).toEqual(["add", "delve"]);
    expect(both.blocked).toEqual([]);
  });

  it("skips quotes and emphasis when capitalizing, but never changes protected text", () => {
    const quoted = 'Additionally, "delve" is out.';
    const span = spanOf(quoted, "Additionally, ");
    const edit = removeSpan(quoted, span, { capitalizeNext: true });
    const a = { text: quoted, findings: [finding("a", "fix", quoted, span, edit)] };
    expect(apply(a, chooseAll(a)).text).toBe('"Delve" is out.');

    const url = "Additionally, https://x.y/z is up and `code` too.";
    const urlSpan = spanOf(url, "Additionally, ");
    const b = {
      text: url,
      findings: [
        finding("b", "fix", url, urlSpan, removeSpan(url, urlSpan, { capitalizeNext: true })),
      ],
    };
    expect(apply(b, chooseAll(b)).text).toBe("https://x.y/z is up and `code` too.");
  });

  it("does not capitalize a word whose lower-case start is part of its spelling", () => {
    const cases: [string, string][] = [
      ["Additionally, eBay grew.", "eBay grew."],
      ["Additionally, iPhone sales rose.", "iPhone sales rose."],
      ["Additionally, ebay grew.", "Ebay grew."],
      ['Additionally, "eBay" grew.', '"eBay" grew.'],
    ];
    for (const [text, expected] of cases) {
      const span = spanOf(text, "Additionally, ");
      const edit = removeSpan(text, span, { capitalizeNext: true });
      const a = { text, findings: [finding("a", "fix", text, span, edit)] };
      expect(apply(a, chooseAll(a)).text, text).toBe(expected);
    }
  });

  it("marks a flag inside a removed sentence as covered", () => {
    const text = "Keep this. Delve into the rich tapestry. Keep that.";
    const model = buildModel(text);
    const sentence = model.sentences[1];
    if (!sentence) throw new Error("expected three sentences");
    const analysis = {
      text,
      findings: [
        finding("cut", "fix", text, sentence, removeSentence(model, sentence)),
        finding("tapestry", "flag", text, spanOf(text, "rich tapestry")),
        finding("keep", "flag", text, spanOf(text, "Keep that")),
      ],
    };
    const result = apply(analysis, chooseAll(analysis));
    expect(result.text).toBe("Keep this. Keep that.");
    expect(result.covered).toEqual(["tapestry"]);
  });

  it("applies an insertion right before a deletion and does not mark it covered", () => {
    const text = "abc def";
    const at = { start: 4, end: 4 };
    const word = spanOf(text, "def");
    const analysis = {
      text,
      findings: [
        finding("ins", "fix", text, at, replaceSpan(at, "X")),
        finding("del", "fix", text, word, replaceSpan(word, "")),
      ],
    };
    const result = apply(analysis, chooseAll(analysis));
    expect(result.text).toBe("abc X");
    expect(result.applied).toEqual(["ins", "del"]);
    expect(result.covered).toEqual([]);
  });

  it("collapses the double space a bare deletion leaves, keeping the trimmed space in the diff", () => {
    const text = "A  b. It is really big.";
    const span = spanOf(text, "really");
    const analysis = { text, findings: [finding("r", "fix", text, span, replaceSpan(span, ""))] };
    const result = apply(analysis, chooseAll(analysis));
    expect(result.text).toBe("A  b. It is big.");
    expect(result.segments).toEqual([
      { type: "same", text: "A  b. It is " },
      { type: "del", text: "really ", findingId: "r" },
      { type: "same", text: "big." },
    ]);
  });

  it("collapses spaces between neighbouring deletions and at line edges", () => {
    const text = "One. X Y Two. Z\nW Next.";
    const findings = ["X", "Y", "Z", "W"].map((part) => {
      const span = spanOf(text, part);
      return finding(part, "fix", text, span, replaceSpan(span, ""));
    });
    const analysis = { text, findings };
    expect(apply(analysis, chooseAll(analysis)).text).toBe("One. Two.\nNext.");
  });

  it("collapses the blank lines a deleted line leaves, keeping \\r\\n", () => {
    const cases: [string, string, string][] = [
      ["One.\n\nCertainly!\n\nTwo.", "Certainly!", "One.\n\nTwo."],
      ["One.\r\n\r\n  Certainly!  \r\n\r\nTwo.\r\n", "Certainly!", "One.\r\n\r\nTwo.\r\n"],
      ["One.\n\nCertainly!", "Certainly!", "One."],
      ["Certainly!\n\nOne.", "Certainly!", "One."],
      ["- a\n- Certainly!\n\nNext.", "- Certainly!", "- a\n\nNext."],
      ["Certainly!", "Certainly!", ""],
    ];
    for (const [text, part, expected] of cases) {
      const span = spanOf(text, part);
      const analysis = { text, findings: [finding("c", "fix", text, span, replaceSpan(span, ""))] };
      expect(apply(analysis, chooseAll(analysis)).text).toBe(expected);
    }
  });

  it("throws on a choice that names no finding or no option", () => {
    const text = "abc";
    const span = { start: 0, end: 1 };
    const analysis = { text, findings: [finding("a", "fix", text, span, replaceSpan(span, "x"))] };
    expect(() => apply(analysis, [{ findingId: "nope", optionIndex: 0 }])).toThrow(/nope/);
    expect(() => apply(analysis, [{ findingId: "a", optionIndex: 1 }])).toThrow(/option 1/);
    const twice = [
      { findingId: "a", optionIndex: 0 },
      { findingId: "a", optionIndex: 0 },
    ];
    expect(() => apply(analysis, twice)).toThrow(/twice/);
  });

  it("stays fast when the output so far is only whitespace", () => {
    const text = "x ".repeat(100_000);
    const findings = [];
    for (let i = 0; i < text.length; i += 2) {
      const span = { start: i, end: i + 1 };
      findings.push(finding(`x@${i}`, "fix", text, span, replaceSpan(span, "")));
    }
    const analysis = { text, findings };
    const choices = chooseAll(analysis);
    const startedAt = performance.now();
    const result = apply(analysis, choices);
    expect(performance.now() - startedAt).toBeLessThan(1000);
    expect(result.text).toBe("");
    expect(result.blocked).toEqual([]);
  });
});

describe("removeSentence", () => {
  const text = "First one. Middle one. Last one.\n\nOnly one.\n\nTail here.";

  function without(sentenceText: string): string {
    const rule: Rule = {
      id: "cut",
      name: "Cut",
      category: "filler",
      kind: "fix",
      signal: "strong",
      summary: "s",
      why: "w",
      examples: [],
      detect: (model) =>
        model.sentences
          .filter((s) => model.text.slice(s.start, s.end) === sentenceText)
          .map((s) => ({
            span: s,
            message: "m",
            options: [{ label: "remove", edit: removeSentence(model, s) }],
          })),
    };
    const analysis = analyze(text, [rule]);
    expect(analysis.findings).toHaveLength(1);
    const out = apply(analysis, chooseAll(analysis)).text;
    expect(out).not.toMatch(/ {2}|\n\s*\n\s*\n|^\s|\s$/);
    return out;
  }

  it("removes the first sentence and the space after it", () => {
    expect(without("First one.")).toBe("Middle one. Last one.\n\nOnly one.\n\nTail here.");
  });

  it("removes a middle sentence", () => {
    expect(without("Middle one.")).toBe("First one. Last one.\n\nOnly one.\n\nTail here.");
  });

  it("removes the last sentence of a paragraph and the space before it", () => {
    expect(without("Last one.")).toBe("First one. Middle one.\n\nOnly one.\n\nTail here.");
  });

  it("removes an only sentence with its paragraph and one line break run", () => {
    expect(without("Only one.")).toBe("First one. Middle one. Last one.\n\nTail here.");
  });

  it("removes the last paragraph without leaving a trailing blank line", () => {
    expect(without("Tail here.")).toBe("First one. Middle one. Last one.\n\nOnly one.");
  });

  it("returns the sentence inside a paragraph and the paragraph for an only sentence", () => {
    const model = buildModel(text);
    const [first, middle, last, only] = model.sentences;
    if (!first || !middle || !last || !only) throw new Error("expected five sentences");
    expect(removeSentence(model, first)).toEqual({ start: 0, end: 10, replacement: "" });
    expect(removeSentence(model, middle)).toEqual({ start: 11, end: 22, replacement: "" });
    expect(removeSentence(model, last)).toEqual({ start: 23, end: 32, replacement: "" });
    expect(removeSentence(model, only)).toEqual({ start: 34, end: 43, replacement: "" });

    const list = "- a\n- b\n\nNext.";
    const item = buildModel(list);
    const b = item.sentences[1];
    if (!b) throw new Error("expected a sentence");
    expect(removeSentence(item, b)).toEqual({ start: 4, end: 7, replacement: "" });
  });

  it("keeps the blank line after a removed list item", () => {
    const list = "- a\n- b\n\nNext.";
    const model = buildModel(list);
    const b = model.sentences[1];
    if (!b) throw new Error("expected a sentence");
    const analysis = {
      text: list,
      findings: [finding("b", "fix", list, b, removeSentence(model, b))],
    };
    expect(apply(analysis, chooseAll(analysis)).text).toBe("- a\n\nNext.");
  });

  /** Removes the sentences at `indexes` from `text` through apply. */
  function removeAt(text: string, indexes: number[]) {
    const model = buildModel(text);
    const findings = indexes.map((i) => {
      const s = model.sentences[i];
      if (!s) throw new Error(`no sentence ${i} in ${JSON.stringify(text)}`);
      return finding(`cut${i}`, "fix", text, s, removeSentence(model, s));
    });
    const analysis = { text, findings };
    return apply(analysis, chooseAll(analysis));
  }

  it("removes neighbouring sentences and paragraphs without blocking each other", () => {
    const sentences = ["Here it is.", "I hope this helps!", "Let me know if you need more."];
    const removals = [
      [0, 1],
      [1, 2],
      [0, 1, 2],
    ];
    for (const sep of [" ", "\n", "\r\n", "\n\n", "\r\n\r\n"]) {
      const eol = sep.includes("\r") ? "\r\n" : "\n";
      for (const end of ["", eol]) {
        const text = sentences.join(sep) + end;
        expect(buildModel(text).sentences).toHaveLength(3);
        for (const indexes of removals) {
          const kept = sentences.filter((_, i) => !indexes.includes(i));
          const result = removeAt(text, indexes);
          const label = `${JSON.stringify(text)} minus ${indexes.join(",")}`;
          expect(result.blocked, label).toEqual([]);
          expect(result.applied, label).toHaveLength(indexes.length);
          expect(result.text, label).toBe(kept.length > 0 ? kept.join(sep) + end : "");
        }
      }
    }
  });

  it("removes every sentence of a paragraph, and neighbours across a paragraph break", () => {
    const all = removeAt("One. Two. Three.", [0, 1, 2]);
    expect(all.blocked).toEqual([]);
    expect(all.text).toBe("");

    for (const eol of ["\n", "\r\n"]) {
      const across = removeAt(`A one. B two.${eol}${eol}C three. D four.`, [1, 2]);
      expect(across.blocked).toEqual([]);
      expect(across.text).toBe(`A one.${eol}${eol}D four.`);
    }
  });
});

describe("edit helpers", () => {
  it("removeSpan takes one adjacent space so no double space remains", () => {
    const cut = (text: string, part: string) => {
      const e = removeSpan(text, spanOf(text, part));
      return text.slice(0, e.start) + text.slice(e.end);
    };
    expect(cut("It is really big.", "really")).toBe("It is big.");
    expect(cut("Sure thing. Done", "Sure thing.")).toBe("Done");
    expect(cut("Done. I hope this helps!", "I hope this helps!")).toBe("Done.");
    expect(cut("It is big really.", "really")).toBe("It is big.");
    expect(cut("foo. Additionally, bar", "Additionally, ")).toBe("foo. bar");
    expect(cut("ab", "a")).toBe("b");
  });

  it("removeSpan sets capitalizeNext only when asked", () => {
    expect(removeSpan("a b", { start: 0, end: 1 })).toEqual({ start: 0, end: 2, replacement: "" });
    expect(removeSpan("a b", { start: 0, end: 1 }, { capitalizeNext: true })).toEqual({
      start: 0,
      end: 2,
      replacement: "",
      capitalizeNext: true,
    });
  });

  it("matchCase keeps an initial capital", () => {
    expect(matchCase("Delve", "look at")).toBe("Look at");
    expect(matchCase("delve", "look at")).toBe("look at");
    expect(matchCase("", "is")).toBe("is");
    expect(matchCase("Serves", "")).toBe("");
  });
});
