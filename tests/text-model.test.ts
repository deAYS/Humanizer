import { describe, expect, it } from "vitest";
import { buildModel, overlapsProtected, sentenceAt } from "../src/core/text-model.ts";

function slices(text: string, spans: { start: number; end: number }[]): string[] {
  return spans.map((s) => text.slice(s.start, s.end));
}

function sentences(text: string): string[] {
  return slices(text, buildModel(text).sentences);
}

describe("protected spans", () => {
  it("marks front matter only at offset 0", () => {
    const text = "---\ntitle: x\n---\nBody text.";
    expect(buildModel(text).protected).toEqual([{ start: 0, end: 16 }]);
    const later = "Intro\n---\ntitle: x\n---\nBody.";
    expect(buildModel(later).protected).toEqual([]);
  });

  it("marks fenced code through the matching fence", () => {
    const text = "Before\n```js\nlet a = 1.\n```\nAfter";
    const [span] = buildModel(text).protected;
    expect(text.slice(span?.start, span?.end)).toBe("```js\nlet a = 1.\n```");
  });

  it("runs an unclosed fence to the end of the text", () => {
    const text = "Before\n~~~\ncode\nmore";
    const [span] = buildModel(text).protected;
    expect(text.slice(span?.start, span?.end)).toBe("~~~\ncode\nmore");
  });

  it("does not close a fence with a different marker", () => {
    const text = "```\na\n~~~\nb\n```\nafter";
    const [span] = buildModel(text).protected;
    expect(text.slice(span?.start, span?.end)).toBe("```\na\n~~~\nb\n```");
  });

  it("marks inline code with single and double backticks", () => {
    const text = "Use `foo()` and ``a`b`` here.";
    expect(slices(text, buildModel(text).protected)).toEqual(["`foo()`", "``a`b``"]);
  });

  it("marks URLs without trailing punctuation", () => {
    const text = "See https://a.b/c. Or www.example.com/x, then (http://d.e/f).";
    expect(slices(text, buildModel(text).protected)).toEqual([
      "https://a.b/c",
      "www.example.com/x",
      "http://d.e/f",
    ]);
  });

  it("keeps a balanced closing parenthesis inside a URL", () => {
    const text = "Read https://en.wikipedia.org/wiki/Foo_(bar) today";
    expect(slices(text, buildModel(text).protected)).toEqual([
      "https://en.wikipedia.org/wiki/Foo_(bar)",
    ]);
  });

  it("marks email addresses", () => {
    const text = "Write to jane.doe+tag@example.co.uk. Thanks.";
    expect(slices(text, buildModel(text).protected)).toEqual(["jane.doe+tag@example.co.uk"]);
  });

  it("merges overlapping spans and sorts them", () => {
    const text = "`see https://a.b/c` and x@y.com";
    const spans = buildModel(text).protected;
    expect(slices(text, spans)).toEqual(["`see https://a.b/c`", "x@y.com"]);
  });

  it("does not look for inline code inside a fence", () => {
    const text = "```\nuse `x` here\n```";
    expect(buildModel(text).protected).toEqual([{ start: 0, end: text.length }]);
  });

  it("does not open a backtick fence whose info string contains a backtick", () => {
    const text = "```x``` text\nNext line. Then more.";
    const model = buildModel(text);
    expect(model.protected.every((s) => s.end <= text.indexOf("\n"))).toBe(true);
    expect(slices(text, model.sentences)).toContain("Then more.");
  });

  it("still opens a tilde fence whose info string contains a backtick", () => {
    const text = "~~~ a`b\ncode\n~~~\nAfter.";
    const [span] = buildModel(text).protected;
    expect(text.slice(span?.start, span?.end)).toBe("~~~ a`b\ncode\n~~~");
  });

  it("marks an indented code block after a blank line or at the start", () => {
    const text = "Run this:\n\n    let a = 1.\n\n\tlet b = 2.\n    let c = 3.\n\nAfter.";
    const model = buildModel(text);
    expect(slices(text, model.protected)).toEqual([
      "    let a = 1.\n\n\tlet b = 2.\n    let c = 3.",
    ]);
    expect(slices(text, model.paragraphs)).toEqual(["Run this:", "After."]);
    expect(slices("    code();\nText.", buildModel("    code();\nText.").protected)).toEqual([
      "    code();",
    ]);
  });

  it("does not mark indented lines that carry on a paragraph or a list item", () => {
    for (const text of [
      "Text goes on\n    on an indented line.",
      "- item\n\n    more of the item.",
      "1. Step one\n   still step one\n\n    more of step one.",
      "- item\n\n  More.\n\n    Still the item.",
    ]) {
      expect(buildModel(text).protected, JSON.stringify(text)).toEqual([]);
    }
  });

  it("still reads an indented list marker as a nested list item", () => {
    const text = "Intro.\n\n    - nested item\n    - another one";
    const model = buildModel(text);
    expect(model.protected).toEqual([]);
    expect(model.paragraphs.map((p) => p.kind)).toEqual(["text", "list-item", "list-item"]);
  });

  it("marks indented code again once a paragraph closes the list", () => {
    const text = "- item\n\nA paragraph.\n\n    code();";
    expect(slices(text, buildModel(text).protected)).toEqual(["    code();"]);
  });
});

describe("paragraphs", () => {
  it("splits on blank lines", () => {
    const text = "One two.\nstill one.\n\nThree.";
    const model = buildModel(text);
    expect(slices(text, model.paragraphs)).toEqual(["One two.\nstill one.", "Three."]);
    expect(model.paragraphs.map((p) => p.kind)).toEqual(["text", "text"]);
  });

  it("treats CRLF as a line break", () => {
    const text = "One.\r\n\r\nTwo.\r\nMore.";
    const model = buildModel(text);
    expect(slices(text, model.paragraphs)).toEqual(["One.", "Two.\r\nMore."]);
  });

  it("makes each list item its own block", () => {
    const text = "- a one\n* b two\n+ c three\n1. d four\n2) e five";
    const model = buildModel(text);
    expect(model.paragraphs.map((p) => p.kind)).toEqual(Array(5).fill("list-item"));
    expect(model.paragraphs.map((p) => text.slice(p.contentStart, p.end))).toEqual([
      "a one",
      "b two",
      "c three",
      "d four",
      "e five",
    ]);
  });

  it("recognises headings and quotes with contentStart after the marker", () => {
    const text = "## Title here\n> quoted line\nplain";
    const model = buildModel(text);
    expect(model.paragraphs.map((p) => p.kind)).toEqual(["heading", "quote", "text"]);
    expect(text.slice(model.paragraphs[0]?.contentStart)).toMatch(/^Title here/);
    expect(text.slice(model.paragraphs[1]?.contentStart, model.paragraphs[1]?.end)).toBe(
      "quoted line",
    );
  });

  it("does not treat emphasis or a rule as a list item", () => {
    const text = "*bold* start\n\n---\n\n#hashtag";
    expect(buildModel(text).paragraphs.map((p) => p.kind)).toEqual(["text", "text", "text"]);
  });

  it("keeps contentStart within a bare marker line", () => {
    const text = "# \n- \n> \n  - \nText.";
    const model = buildModel(text);
    expect(model.paragraphs.map((p) => p.kind)).toEqual([
      "heading",
      "list-item",
      "quote",
      "list-item",
      "text",
    ]);
    for (const p of model.paragraphs) expect(p.contentStart).toBeLessThanOrEqual(p.end);
    expect(slices(text, model.sentences)).toEqual(["Text."]);
  });

  it("produces no paragraph for fenced code or front matter", () => {
    const text = "---\na: b\n---\nIntro.\n```\ncode\n```\nOutro.";
    expect(slices(text, buildModel(text).paragraphs)).toEqual(["Intro.", "Outro."]);
  });
});

describe("sentences", () => {
  it("does not split on abbreviations or decimals", () => {
    expect(sentences("The U.S. grew 2.5% in Q3. Dr. Lee disagreed.")).toEqual([
      "The U.S. grew 2.5% in Q3.",
      "Dr. Lee disagreed.",
    ]);
  });

  it("does not split after single capital initials", () => {
    expect(sentences("J. R. R. Tolkien wrote it. Then he left.")).toEqual([
      "J. R. R. Tolkien wrote it.",
      "Then he left.",
    ]);
  });

  it("does not split an ellipsis followed by lowercase", () => {
    expect(sentences("Wait... what? Yes.")).toEqual(["Wait... what?", "Yes."]);
  });

  it("keeps the period of a URL that ends a sentence out of the URL", () => {
    const text = "See https://a.b/c. Next.";
    const model = buildModel(text);
    expect(slices(text, model.protected)).toEqual(["https://a.b/c"]);
    expect(slices(text, model.sentences)).toEqual(["See https://a.b/c.", "Next."]);
  });

  it("does not split inside inline code", () => {
    expect(sentences("Call `a. B` now. Then stop.")).toEqual(["Call `a. B` now.", "Then stop."]);
  });

  it("includes closing quotes and brackets and splits on digits and quotes", () => {
    expect(sentences('He said "stop." 5 men left (really!) "Then" ended.')).toEqual([
      'He said "stop."',
      "5 men left (really!)",
      '"Then" ended.',
    ]);
  });

  it("excludes surrounding whitespace and records the paragraph", () => {
    const text = "  First one.   Second one.  \n\nThird.";
    const model = buildModel(text);
    expect(slices(text, model.sentences)).toEqual(["First one.", "Second one.", "Third."]);
    expect(model.sentences.map((s) => s.paragraph)).toEqual([0, 0, 1]);
  });

  it("starts a heading sentence after the marker", () => {
    expect(sentences("# Big news. Really")).toEqual(["Big news.", "Really"]);
  });

  it("splits a sentence that ends the text with no punctuation", () => {
    expect(sentences("No end here")).toEqual(["No end here"]);
  });
});

describe("quoted spans", () => {
  it("matches straight and curly pairs", () => {
    const text = 'He said "go now" and “stay” too.';
    expect(slices(text, buildModel(text).quoted)).toEqual(['"go now"', "“stay”"]);
  });

  it("ignores an unmatched mark", () => {
    const text = 'a 12" pipe and "the rest';
    expect(buildModel(text).quoted).toEqual([]);
  });

  it("does not pair quotes across paragraphs", () => {
    const text = 'One "open\n\nclose" two';
    expect(buildModel(text).quoted).toEqual([]);
  });

  it("does not protect quoted text", () => {
    const text = 'He said "go now".';
    expect(buildModel(text).protected).toEqual([]);
  });
});

describe("lookups", () => {
  const text = "Mail a@b.co. Then see `x`.";
  const model = buildModel(text);

  it("reports overlap with protected spans", () => {
    expect(overlapsProtected(model, { start: 5, end: 11 })).toBe(true);
    expect(overlapsProtected(model, { start: 0, end: 5 })).toBe(false);
    expect(overlapsProtected(model, { start: 11, end: 20 })).toBe(false);
    expect(overlapsProtected(model, { start: 0, end: text.length })).toBe(true);
  });

  it("finds the sentence at an offset", () => {
    expect(sentenceAt(model, 2)?.paragraph).toBe(0);
    expect(sentenceAt(model, 14)).toEqual(model.sentences[1]);
    expect(sentenceAt(model, 12)).toBeUndefined();
    expect(sentenceAt(model, 999)).toBeUndefined();
  });

  it("matches a linear scan on every offset of a text with many spans", () => {
    const long = "See `a`. Mail x@y.co now. Read https://a.b/c! ".repeat(40);
    const m = buildModel(long);
    for (let start = 0; start <= long.length; start++) {
      const expectedSentence = m.sentences.find((s) => s.start <= start && start < s.end);
      expect(sentenceAt(m, start)).toBe(expectedSentence);
      for (const width of [0, 1, 3]) {
        const span = { start, end: start + width };
        const expected = m.protected.some((p) => p.start < span.end && span.start < p.end);
        expect(overlapsProtected(m, span)).toBe(expected);
      }
    }
  });

  it("builds a model of 200 KB full of code spans and periods in under a second", () => {
    const big = "`a` b. ".repeat(30000);
    const t0 = performance.now();
    const m = buildModel(big);
    expect(performance.now() - t0).toBeLessThan(1000);
    expect(m.protected).toHaveLength(30000);
  });

  it("builds a model of 200 KB of letters with no @ in under a second", () => {
    const big = "a".repeat(200000);
    const t0 = performance.now();
    const m = buildModel(big);
    expect(performance.now() - t0).toBeLessThan(1000);
    expect(m.protected).toEqual([]);
  });

  it("finds email addresses after failed and long candidates", () => {
    const text = `x@y @@ a@b.c ${"k".repeat(50000)}@example.com jo@ex.org.`;
    expect(slices(text, buildModel(text).protected)).toEqual([
      `${"k".repeat(50000)}@example.com`,
      "jo@ex.org",
    ]);
  });
});
