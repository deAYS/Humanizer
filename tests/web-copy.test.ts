import { readdirSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { analyze } from "../src/core/index.ts";
import { rules } from "../src/rules/index.ts";
import { PROMPT_INTRO } from "../src/web/prompt.ts";
import { escapeHtml, fillRuleMarkers, ruleSampleHtml } from "../src/web/static-html.ts";
import { STRINGS } from "../src/web/strings.ts";

const html = readFileSync(new URL("../index.html", import.meta.url), "utf8");

const INLINE = new Set(["a", "span", "code", "strong", "em", "abbr", "kbd", "label"]);

/** The text a reader sees: no head, scripts or comments; block elements become paragraphs. */
function visibleText(source: string): string {
  const title = /<title>([\s\S]*?)<\/title>/.exec(source)?.[1] ?? "";
  const body = /<body>([\s\S]*)<\/body>/.exec(source)?.[1] ?? "";
  const text = body
    .replace(/<!--[\s\S]*?-->/g, "")
    .replace(/<(script|style)\b[\s\S]*?<\/\1>/g, "")
    .replace(/<\/?([a-z0-9]+)\b[^>]*>/gi, (_m, tag: string) =>
      INLINE.has(tag.toLowerCase()) ? "" : "\n\n",
    )
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&amp;/g, "&");
  // Collapse the source indentation; keep paragraph breaks.
  const paragraphs = `${title}\n\n${text}`
    .split(/\n\s*\n/)
    .map((p) => p.replace(/\s+/g, " ").trim())
    .filter(Boolean);
  return paragraphs.join("\n\n");
}

/** Every string the script can put on the page, one per paragraph. */
function scriptText(): string {
  const out: string[] = [PROMPT_INTRO];
  const walk = (value: unknown) => {
    if (typeof value === "string") out.push(value.trim());
    else if (typeof value === "function") out.push(String(value(1, 2, 3)).trim());
    else if (value && typeof value === "object") for (const v of Object.values(value)) walk(v);
  };
  walk(STRINGS);
  return out.filter(Boolean).join("\n\n");
}

function strongFindings(text: string) {
  return analyze(text, rules)
    .findings.filter((f) => f.signal === "strong")
    .map((f) => `${f.ruleId}: ${f.excerpt}`);
}

describe("the page's own copy", () => {
  it("has the visible strings of index.html", () => {
    const text = visibleText(html);
    expect(text).toContain("Strip the chatbot habits out of your text.");
    expect(text).toContain("What it does not do");
    expect(text).not.toMatch(/<\/?[a-z]+[\s>]/);
  });

  it("passes its own checker: no strong finding in index.html", () => {
    expect(strongFindings(visibleText(html))).toEqual([]);
  });

  it("passes its own checker: no strong finding in the strings the script adds", () => {
    expect(strongFindings(scriptText())).toEqual([]);
  });

  it("has no em dash character in the page or its strings", () => {
    expect(html).not.toContain("\u2014");
    expect(scriptText()).not.toContain("\u2014");
  });
});

describe("web source files", () => {
  it("contain no em dash character; strings that need one use an escape", () => {
    const EM_DASH = String.fromCharCode(0x2014);
    const files = [
      "index.html",
      "vite.config.ts",
      "public/favicon.svg",
      ...readdirSync(new URL("../src/web/", import.meta.url)).map((f) => `src/web/${f}`),
    ];
    for (const file of files) {
      const source = readFileSync(new URL(`../${file}`, import.meta.url), "utf8");
      expect(source.includes(EM_DASH), file).toBe(false);
    }
  });
});

describe("rule sample", () => {
  it("escapes HTML in rule text", () => {
    expect(escapeHtml(`<script>"a" & 'b'</script>`)).toBe(
      "&lt;script&gt;&quot;a&quot; &amp; &#39;b&#39;&lt;/script&gt;",
    );
  });

  it("lists the five sample rules with links to their pages", () => {
    const sample = ruleSampleHtml(rules, ["chat-opener", "copula-avoidance"]);
    expect(sample).toContain('<a href="/Humanizer/rules/chat-opener/">Chatbot opener</a>');
    expect(sample).toContain("&quot;Serves as&quot; for &quot;is&quot;");
    expect(() => ruleSampleHtml(rules, ["no-such-rule"])).toThrow(/no-such-rule/);
  });

  it("fills both markers in index.html", () => {
    const filled = fillRuleMarkers(html, rules);
    expect(filled).not.toContain("<!--rule-sample-->");
    expect(filled).toContain(`All ${rules.length} rules`);
    for (const id of [
      "chat-opener",
      "ai-vocabulary",
      "copula-avoidance",
      "negative-parallelism",
      "citation-artifact",
    ]) {
      expect(filled).toContain(`href="/Humanizer/rules/${id}/"`);
    }
    expect(() => fillRuleMarkers("<html></html>", rules)).toThrow(/marker/);
  });
});
