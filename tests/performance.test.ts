import { describe, expect, it } from "vitest";
import { acceptAll, analyze, apply } from "../src/core/index.ts";
import { rules } from "../src/rules/index.ts";
import { SAMPLE } from "../src/web/sample.ts";

describe("all rules on a large input", () => {
  it("analyzes and applies 200 KB of chatbot-style text in under a second", () => {
    const text = `${SAMPLE}\n\n`.repeat(Math.ceil(200_000 / (SAMPLE.length + 2)));
    const startedAt = performance.now();
    const analysis = analyze(text, rules);
    apply(analysis, acceptAll(analysis));
    expect(performance.now() - startedAt).toBeLessThan(1000);
    expect(analysis.findings.length).toBeGreaterThan(0);
  });
});
