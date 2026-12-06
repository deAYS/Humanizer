import type { Rule } from "../core/index.ts";

/**
 * HTML written into index.html at build time, so the rule examples are in the page itself and not
 * only in the script. Rule text is escaped: it quotes the very patterns it describes.
 */

const ESCAPES: Record<string, string> = {
  "&": "&amp;",
  "<": "&lt;",
  ">": "&gt;",
  '"': "&quot;",
  "'": "&#39;",
};

export function escapeHtml(text: string): string {
  return text.replace(/[&<>"']/g, (ch) => ESCAPES[ch] as string);
}

/** The rules shown under "What it checks", in this order. */
export const SAMPLE_RULE_IDS = [
  "chat-opener",
  "ai-vocabulary",
  "copula-avoidance",
  "negative-parallelism",
  "citation-artifact",
] as const;

/** A definition list of the sample rules: name linked to its page, then its summary. */
export function ruleSampleHtml(ruleSet: readonly Rule[], ids: readonly string[]): string {
  const items = ids.map((id) => {
    const rule = ruleSet.find((r) => r.id === id);
    if (!rule) throw new Error(`The rule sample names "${id}", which is not a rule.`);
    const href = `/Humanizer/rules/${encodeURIComponent(rule.id)}/`;
    return `<div><dt><a href="${href}">${escapeHtml(rule.name)}</a></dt><dd>${escapeHtml(rule.summary)}</dd></div>`;
  });
  return `<dl class="rule-sample">${items.join("")}</dl>`;
}

/** Fills the two markers index.html leaves for the rule sample and the rule count. */
export function fillRuleMarkers(html: string, ruleSet: readonly Rule[]): string {
  for (const marker of ["<!--rule-sample-->", "<!--rule-count-->"]) {
    if (!html.includes(marker)) throw new Error(`index.html is missing the ${marker} marker.`);
  }
  return html
    .replace("<!--rule-sample-->", ruleSampleHtml(ruleSet, SAMPLE_RULE_IDS))
    .replace("<!--rule-count-->", String(ruleSet.length));
}
