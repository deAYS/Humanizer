import { describe, expect, it } from "vitest";
import type { ApplyResult } from "../src/core/index.ts";
import { straightenQuotes, straightenResult } from "../src/web/quotes.ts";

describe("straightenQuotes", () => {
  it("turns curly double and single quotes into straight ones", () => {
    expect(straightenQuotes("\u201CIt\u2019s fine,\u201D she said. \u2018Yes.\u2019", [])).toBe(
      "\"It's fine,\" she said. 'Yes.'",
    );
    expect(straightenQuotes("\u201Elow\u201F \u201Ahigh\u201B", [])).toBe("\"low\" 'high'");
  });

  it("leaves protected spans byte for byte", () => {
    const text = "Say \u201Chi\u201D and run `echo \u201Chi\u201D` now.";
    const code = text.indexOf("`");
    const span = { start: code, end: text.lastIndexOf("`") + 1 };
    expect(straightenQuotes(text, [span])).toBe('Say "hi" and run `echo \u201Chi\u201D` now.');
  });

  it("accepts protected spans in any order", () => {
    const text = "\u201Ca\u201D \u201Cb\u201D \u201Cc\u201D";
    const spans = [
      { start: 8, end: 11 },
      { start: 0, end: 3 },
    ];
    expect(straightenQuotes(text, spans)).toBe('\u201Ca\u201D "b" \u201Cc\u201D');
  });

  it("keeps the length and leaves other text alone", () => {
    const text = "Plain text with 12\u2033 primes and \u00ABguillemets\u00BB.";
    expect(straightenQuotes(text, [])).toBe(text);
    const curly = "\u201Cx\u201D";
    expect(straightenQuotes(curly, []).length).toBe(curly.length);
  });
});

describe("straightenResult", () => {
  it("straightens the output and the kept and inserted segments, but not deletions", () => {
    const r: ApplyResult = {
      text: "\u201CHi\u201D, see `\u2018x\u2019`.",
      segments: [
        { type: "same", text: "\u201CHi\u201D" },
        { type: "del", text: " \u2014 \u2018old\u2019", findingId: "a@0" },
        { type: "ins", text: ", see ", findingId: "a@0" },
        { type: "same", text: "`\u2018x\u2019`." },
      ],
      applied: ["a@0"],
      blocked: [],
      covered: [],
    };
    const s = straightenResult(r);
    expect(s.text).toBe('"Hi", see `\u2018x\u2019`.');
    expect(s.segments).toEqual([
      { type: "same", text: '"Hi"' },
      { type: "del", text: " \u2014 \u2018old\u2019", findingId: "a@0" },
      { type: "ins", text: ", see ", findingId: "a@0" },
      { type: "same", text: "`\u2018x\u2019`." },
    ]);
    expect(s.applied).toBe(r.applied);
  });
});
