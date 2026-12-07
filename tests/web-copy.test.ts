import { readdirSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import type { Rule } from "../src/core/index.ts";
import { analyze } from "../src/core/index.ts";
import { rules } from "../src/rules/index.ts";
import {
  notFoundPage,
  rulePage,
  rulesIndexPage,
  ruleTitle,
  whyParagraphs,
} from "../src/site/templates.ts";
import { PROMPT_INTRO } from "../src/web/prompt.ts";
import { escapeHtml, fillRuleMarkers, ruleSampleHtml } from "../src/web/static-html.ts";
import { STRINGS } from "../src/web/strings.ts";

const html = readFileSync(new URL("../index.html", import.meta.url), "utf8");
const css = readFileSync(new URL("../src/web/styles.css", import.meta.url), "utf8");

const INLINE = new Set(["a", "span", "code", "strong", "em", "abbr", "kbd", "label"]);

/**
 * The text a reader sees: no head, scripts or comments; block elements become paragraphs.
 * The title is kept, but the rest of the head is left out on purpose: the meta description, the
 * Open Graph text and the JSON-LD name the very patterns the tool finds ("delve", "I hope this
 * helps") so search engines can match them. Quoting a pattern is not using it, but the rules
 * cannot tell the difference, and that text is never shown on the page.
 */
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

/** The words CSS puts on the page or in front of screen readers, e.g. " [removed: ". */
function cssText(): string[] {
  return [...css.matchAll(/content:\s*"([^"]*)"/g)]
    .map((m) => (m[1] as string).trim())
    .filter((t) => /[a-z]/i.test(t));
}

/** Strings the script joins into one sentence, checked as the reader gets them. */
function joinedText(): string[] {
  return [
    `${STRINGS.conflictBefore}"the steps"${STRINGS.conflictAfter}`,
    `${STRINGS.acceptedPrefix}remove`,
    `${STRINGS.acceptPrefix}is`,
    STRINGS.summary(1, 1, 1),
    STRINGS.summary(0, 0, 0),
    STRINGS.summary(2, 1, 0, 1),
    STRINGS.summary(3, 4, 2, 2),
    STRINGS.announce(3, 25, STRINGS.flagTag, "the steps"),
    STRINGS.announce(1, 25, STRINGS.tags.applied, "the opener"),
    STRINGS.filterName(STRINGS.filters.suggestion, 16),
    STRINGS.next(3, 25),
    STRINGS.conflictLink("the steps"),
  ];
}

/** Every string the script can put on the page, one per paragraph. */
function scriptText(): string {
  const out: string[] = [PROMPT_INTRO, ...cssText(), ...joinedText()];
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
    expect(text).toContain(
      "finds chatbot habits in your text and fixes the safe ones. Runs in your browser.",
    );
    expect(text).toContain("Checks when you finish editing. Esc returns to review.");
    expect(text).toContain("pick the first option");
    expect(text).toContain("What it does not do");
    expect(text).toContain(
      "Detectors look at statistical features that these rules are not designed to change.",
    );
    expect(text).not.toMatch(/<\/?[a-z]+[\s>]/);
  });

  it("tells Mac users which keys copy when the clipboard fails", () => {
    expect(STRINGS.copyFailed).toBe(
      "Copy failed. Select the text and press Ctrl+C (Cmd+C on a Mac).",
    );
  });

  it("passes its own checker: no strong finding in index.html", () => {
    expect(strongFindings(visibleText(html))).toEqual([]);
  });

  it("passes its own checker: no strong finding in the strings the script adds", () => {
    expect(strongFindings(scriptText())).toEqual([]);
  });

  it("covers the spoken CSS labels and the sentences the script joins", () => {
    expect(cssText()).toEqual(expect.arrayContaining(["[removed:", "[added:"]));
    const text = scriptText();
    expect(text).toContain('Conflicts with "the steps". Undo that one to apply this.');
    expect(text).toContain("Accepted: remove");
    expect(text).toContain("1 fixed, 1 suggestion, 1 to review");
    expect(text).toContain("2 fixed, 1 suggestion (1 accepted), 0 to review");
    expect(text).toContain("3 fixed, 4 suggestions (2 accepted), 2 to review");
    expect(text).not.toContain("(0 accepted)");
    expect(text).toContain("3 of 25: review, the steps");
    expect(text).toContain("Show suggestions, 16");
    expect(text).toContain("Next finding (now 3 of 25)");
    expect(text).toContain("Nothing of this kind in the text.");
  });

  it("has no em dash character in the page or its strings", () => {
    expect(html).not.toContain("\u2014");
    expect(scriptText()).not.toContain("\u2014");
  });
});

const CSS_HREF = "/Humanizer/assets/index.css";
const SCRIPT_HREF = "/Humanizer/assets/theme.js";

/**
 * A generated page's own words. Left out: the rendered examples, which are there to show the
 * patterns, and the rule text (names, summaries, explanations), which quotes them.
 */
function siteText(html: string, ruleSet: readonly Rule[]): string {
  let out = html.replace(/<div class="output">[\s\S]*?<\/div>/g, "");
  // The explanations first, as rendered: they can hold links to other rules.
  for (const p of ruleSet.flatMap((r) => whyParagraphs(r))) out = out.split(p).join("");
  const quoted = ruleSet.flatMap((r) => [ruleTitle(r), r.name, r.summary]);
  for (const q of quoted) out = out.split(escapeHtml(q)).join("");
  return visibleText(out);
}

/**
 * The meta description, run through the rules too. A rule page's description is the rule's own
 * summary, which quotes the pattern it describes, so it is covered by the rule data's tests and
 * left out here. The index and 404 descriptions are the site's own words and are checked.
 */
function descriptionText(html: string, ruleSet: readonly Rule[]): string {
  let out = /<meta name="description" content="([^"]*)"/.exec(html)?.[1] ?? "";
  for (const r of ruleSet) out = out.split(escapeHtml(r.summary)).join("");
  return visibleText(`<body>${out}</body>`);
}

function sitePages(): { name: string; text: string }[] {
  return [
    ...rules.map((r) => ({
      name: r.id,
      text: siteText(rulePage(r, CSS_HREF, SCRIPT_HREF), [r]),
    })),
    { name: "rules index", text: siteText(rulesIndexPage(rules, CSS_HREF, SCRIPT_HREF), rules) },
    { name: "404", text: siteText(notFoundPage(CSS_HREF, SCRIPT_HREF), []) },
  ];
}

describe("the generated pages' own copy", () => {
  it("keeps the page's own words and drops the examples and rule text", () => {
    const opener = sitePages().find((p) => p.name === "chat-opener")?.text ?? "";
    expect(opener).toContain("Why it reads as machine-written");
    expect(opener).toContain("Fixed automatically, and you can undo it.");
    expect(opener).toContain("This rule adapts material from Signs of AI writing");
    expect(opener).not.toContain("Great question");
    const notFound = sitePages().find((p) => p.name === "404")?.text ?? "";
    expect(notFound).toContain("Page not found");
  });

  it("passes its own checker: no strong finding in any page's meta description", () => {
    const all = [
      ...rules.map((r) => rulePage(r, CSS_HREF, SCRIPT_HREF)),
      rulesIndexPage(rules, CSS_HREF, SCRIPT_HREF),
      notFoundPage(CSS_HREF, SCRIPT_HREF),
    ];
    for (const html of all) expect(strongFindings(descriptionText(html, rules))).toEqual([]);
    const index = descriptionText(rulesIndexPage(rules, CSS_HREF, SCRIPT_HREF), rules);
    expect(index).toContain("Every pattern Humanizer checks");
  });

  it("passes its own checker: no strong finding on any rule page, the index or the 404 page", () => {
    for (const { name, text } of sitePages()) {
      expect(strongFindings(text), name).toEqual([]);
    }
  });
});

describe("web source files", () => {
  it("contain no em dash character; strings that need one use an escape", () => {
    const EM_DASH = String.fromCharCode(0x2014);
    const files = [
      "index.html",
      "vite.config.ts",
      "public/favicon.svg",
      "public/robots.txt",
      "scripts/build-pages.ts",
      ".github/workflows/pages.yml",
      ...readdirSync(new URL("../src/site/", import.meta.url)).map((f) => `src/site/${f}`),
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

  it("counts every rule the rule modules define, so the page count cannot drift", async () => {
    const dir = new URL("../src/rules/", import.meta.url);
    const defined = new Set<string>();
    for (const file of readdirSync(dir).filter((f) => f.endsWith(".ts") && f !== "index.ts")) {
      const mod: Record<string, unknown> = await import(new URL(file, dir).href);
      for (const value of Object.values(mod)) {
        const rule = value as { id?: unknown; detect?: unknown };
        if (typeof rule?.id === "string" && typeof rule.detect === "function") defined.add(rule.id);
      }
    }
    expect(defined.size).toBe(rules.length);
    expect(new Set(rules.map((r) => r.id))).toEqual(defined);
    // The page has no number of its own: the link text is filled from the rule list.
    expect(html).toContain("All <!--rule-count--> rules");
    expect(fillRuleMarkers(html, rules)).toContain(`All ${defined.size} rules</a>`);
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
