import { describe, expect, it } from "vitest";
import { analyze, apply, defaultChoices } from "../src/core/index.ts";
import { rules } from "../src/rules/index.ts";
import { copyTexts, PROMPT_INTRO, rewritePrompt } from "../src/web/prompt.ts";
import { SAMPLE } from "../src/web/sample.ts";
import { acceptAllSuggestions, createState, ignore, result, toggle } from "../src/web/state.ts";

const ATTRIBUTION = "This credits a claim to unnamed experts or sources the reader cannot check.";
const SIGNIFICANCE = "This phrase tells the reader something is important instead of showing why.";
const DELVE = '"delve into" is a word chatbots overuse, and a plainer word says the same.';
const SERVES_AS = '"Serves as" is a roundabout way to say "is".';

function promptFor(text: string) {
  const a = analyze(text, rules);
  return rewritePrompt(a, apply(a, defaultChoices(a)));
}

describe("rewritePrompt", () => {
  it("returns an empty string when nothing is left to rewrite", () => {
    expect(promptFor("The bridge opened in 1932.")).toBe("");
    expect(promptFor("")).toBe("");
  });

  it("quotes the sentence a flag sits in, with the finding's own message", () => {
    expect(promptFor("Experts say the bridge is old. The river is wide.")).toBe(
      `${PROMPT_INTRO}\n\n1. "Experts say the bridge is old."\n   Problem: ${ATTRIBUTION}`,
    );
  });

  it("names the words in each problem, not the rule's general summary", () => {
    const out = promptFor("We will delve into the plan. The plan serves as a guide.");
    expect(out).toContain(`Problem: ${DELVE}`);
    expect(out).toContain(`Problem: ${SERVES_AS}`);
    for (const id of ["ai-vocabulary", "copula-avoidance"]) {
      const summary = rules.find((r) => r.id === id)?.summary as string;
      expect(out).not.toContain(summary);
    }
  });

  it("lists a repeated message once per sentence", () => {
    expect(promptFor("The plan serves as a guide and serves as a map.")).toBe(
      `${PROMPT_INTRO}\n\n1. "The plan serves as a guide and serves as a map."\n   Problem: ${SERVES_AS}`,
    );
  });

  it("starts with the plain instructions", () => {
    expect(PROMPT_INTRO).toBe(
      "Rewrite the passages below so they read like a person wrote them. Keep the meaning and the facts. Use plain words, vary the sentence length, and cut anything that only adds emphasis. Do not add new information. Return only the rewritten passages, numbered the same way.",
    );
  });

  it("lists open suggestions and leaves out accepted and ignored ones", () => {
    const text = "We will delve into the plan. The plan serves as a guide for the team.";
    const s = createState(text);
    const both = rewritePrompt(s.analysis, result(s), s.ignored);
    expect(both).toContain(`1. "We will delve into the plan."\n   Problem: ${DELVE}`);
    expect(both).toContain(
      `2. "The plan serves as a guide for the team."\n   Problem: ${SERVES_AS}`,
    );

    const accepted = toggle(s, "ai-vocabulary@8", 0);
    const afterAccept = rewritePrompt(accepted.analysis, result(accepted), accepted.ignored);
    expect(afterAccept).not.toContain("delve");
    expect(afterAccept).toContain('1. "The plan serves as a guide for the team."');

    const quiet = ignore(accepted, "copula-avoidance@38");
    expect(rewritePrompt(quiet.analysis, result(quiet), quiet.ignored)).toBe("");
  });

  it("gives one entry per sentence, with each problem on its own line", () => {
    const out = promptFor("The museum serves as a testament to the city. It opened in 1932.");
    expect(out).toBe(
      `${PROMPT_INTRO}\n\n1. "The museum serves as a testament to the city."\n   Problem: ${SERVES_AS}\n   Problem: ${SIGNIFICANCE}`,
    );
  });

  it("quotes the sentence as it reads now, with accepted edits in it", () => {
    const s = toggle(
      createState("The museum serves as a testament to the city. It opened in 1932."),
      "copula-avoidance@11",
      0,
    );
    expect(rewritePrompt(s.analysis, result(s), s.ignored)).toBe(
      `${PROMPT_INTRO}\n\n1. "The museum is a testament to the city."\n   Problem: ${SIGNIFICANCE}`,
    );
  });

  it("leaves out fixes, including reverted ones, and findings hidden by a deletion", () => {
    const s = createState("Great question! The bridge opened in 1932.");
    expect(rewritePrompt(s.analysis, result(s), s.ignored)).toBe("");
    const reverted = toggle(s, s.analysis.findings[0]?.id as string);
    expect(rewritePrompt(reverted.analysis, result(reverted), reverted.ignored)).toBe("");

    // Accepting everything in the example removes "Additionally,", which hides the
    // vocabulary-cluster flag on that word; its sentence then has nothing left to rewrite.
    const all = acceptAllSuggestions(createState(SAMPLE));
    const r = result(all);
    expect(r.covered.some((id) => id.startsWith("vocabulary-cluster@"))).toBe(true);
    const out = rewritePrompt(all.analysis, r, all.ignored);
    expect(out).toContain("Experts say that offsites boost morale");
    expect(out).not.toContain("clear agenda");
  });

  it("puts a sentence that spans lines on one line", () => {
    expect(promptFor("Experts say the bridge\nis old. Fine.")).toContain(
      '1. "Experts say the bridge is old."',
    );
  });
});

describe("copyTexts", () => {
  const text = "Experts say the \u201Cbridge\u201D is old. The river is wide.";

  it("builds the prompt from the result as shown, straight quotes included", () => {
    const s = createState(text);
    const straight = copyTexts(s, result(s), true);
    expect(straight.text).toBe('Experts say the "bridge" is old. The river is wide.');
    expect(straight.prompt).toContain('1. "Experts say the "bridge" is old."');
    expect(straight.shown.text).toBe(straight.text);
  });

  it("keeps curly quotes in both when straightening is off", () => {
    const s = createState(text);
    const curly = copyTexts(s, result(s), false);
    expect(curly.text).toBe(text);
    expect(curly.prompt).toContain('1. "Experts say the \u201Cbridge\u201D is old."');
  });
});
