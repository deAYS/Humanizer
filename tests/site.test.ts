import { createHash } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import type { Rule } from "../src/core/index.ts";
import { rules } from "../src/rules/index.ts";
import { contentSecurityPolicy, withCsp } from "../src/site/csp.ts";
import {
  notFoundPage,
  rulePage,
  rulesIndexPage,
  ruleTitle,
  SITE_URL,
  sitemap,
} from "../src/site/templates.ts";
import { escapeHtml, fillRuleMarkers } from "../src/web/static-html.ts";

const CSS = "/Humanizer/assets/index-abc123.css";
const SCRIPT = "/Humanizer/assets/theme-def456.js";
const indexHtml = readFileSync(new URL("../index.html", import.meta.url), "utf8");
const publicFiles = readdirSync(new URL("../public/", import.meta.url));

const ruleById = (id: string): Rule => {
  const rule = rules.find((r) => r.id === id);
  if (!rule) throw new Error(`No rule ${id}`);
  return rule;
};

const XSS = "<script>alert(1)</script>";

const hostile: Rule = {
  id: "hostile-rule",
  name: `Bad ${XSS} name`,
  category: "filler",
  kind: "flag",
  signal: "weak",
  summary: `Summary with ${XSS} & "quotes".`,
  why: `Why with ${XSS} in it, long enough to be a real explanation of the rule and its reasons.`,
  examples: [{ input: `Example ${XSS} text.`, flagged: [] }],
  // A flag over hostile text: the mark path.
  detect: (model) => {
    const start = model.text.indexOf(XSS);
    return [{ span: { start, end: start + XSS.length }, message: "Hostile." }];
  },
};

const REPLACEMENT = "<script>fix()</script>";

/** The same, as a fix: its replacement is hostile, so the del and ins paths are exercised. */
const hostileFix: Rule = {
  ...hostile,
  id: "hostile-fix",
  kind: "fix",
  detect: (model) => {
    const end = model.text.indexOf(" ");
    return [
      {
        span: { start: 0, end },
        message: "Hostile.",
        options: [{ label: "x", edit: { start: 0, end, replacement: REPLACEMENT } }],
      },
    ];
  },
};

function attr(html: string, name: string): string[] {
  return [...html.matchAll(new RegExp(`\\s${name}="([^"]*)"`, "g"))].map((m) => m[1] as string);
}

function linksOf(html: string): string[] {
  return [...attr(html, "href"), ...attr(html, "src")];
}

/** Collapses whitespace so markup copied into a template compares equal to index.html. */
function squash(html: string): string {
  return html.replace(/\s+/g, " ").replace(/>\s+</g, "><").trim();
}

function block(html: string, tag: string, cls: string): string {
  const m = new RegExp(`<${tag} class="${cls}"[\\s\\S]*?</${tag}>`).exec(html);
  if (!m) throw new Error(`No <${tag} class="${cls}">`);
  return m[0];
}

function themeSnippet(html: string): string {
  const m = /<script>([\s\S]*?)<\/script>/.exec(html);
  if (!m) throw new Error("No inline script");
  return squash(m[1] as string);
}

const pages = () => [
  ...rules.map((r) => ({
    path: `/Humanizer/rules/${r.id}/`,
    html: rulePage(r, CSS, SCRIPT),
  })),
  { path: "/Humanizer/rules/", html: rulesIndexPage(rules, CSS, SCRIPT) },
  { path: "/Humanizer/404.html", html: notFoundPage(CSS, SCRIPT) },
];

describe("rule pages", () => {
  it("escapes HTML in every piece of rule text, including the JSON-LD", () => {
    const html = rulePage(hostile, CSS, SCRIPT);
    expect(html).not.toContain("<script>alert");
    expect(html).not.toContain("</script><");
    expect(html).toContain(`<h1>Bad ${escapeHtml(XSS)} name</h1>`);
    expect(html).toContain(escapeHtml(hostile.summary));
    expect(html).toContain(escapeHtml(hostile.why));
    expect(html).toContain(`Example <mark class="hit">${escapeHtml(XSS)}</mark> text.`);
    const ld = /<script type="application\/ld\+json">([\s\S]*?)<\/script>/.exec(html);
    const data = JSON.parse(ld?.[1] ?? "null");
    expect(data.itemListElement[2].name).toBe(hostile.name);
    // The flag path: the hostile text sits in a mark, escaped.
    expect(html).toContain(`<mark class="hit">${escapeHtml(XSS)}</mark>`);
  });

  it("escapes hostile text in the del and ins of a fix", () => {
    const html = rulePage(hostileFix, CSS, SCRIPT);
    expect(html).not.toContain("<script>fix");
    expect(html).toContain("<del>Example</del>");
    expect(html).toContain(`<ins>${escapeHtml(REPLACEMENT)}</ins>`);
    expect(html).toContain(escapeHtml(XSS));
    expect(html).not.toContain("<script>alert");
  });

  it("uses the exact-case canonical URL, also for og:url and the breadcrumb", () => {
    for (const rule of rules) {
      const html = rulePage(rule, CSS, SCRIPT);
      const url = `https://deays.github.io/Humanizer/rules/${rule.id}/`;
      expect(html).toContain(`<link rel="canonical" href="${url}" />`);
      expect(html).toContain(`<meta property="og:url" content="${url}" />`);
      expect(html).toContain(`"item":"${url}"`);
      expect(html).not.toMatch(/deays\.github\.io\/humanizer/);
    }
  });

  it("credits the Wikipedia page and the CC BY-SA licence on every rule page", () => {
    for (const rule of rules) {
      const html = rulePage(rule, CSS, SCRIPT);
      expect(html, rule.id).toContain(
        'href="https://en.wikipedia.org/wiki/Wikipedia:Signs_of_AI_writing"',
      );
      expect(html, rule.id).toContain('href="https://creativecommons.org/licenses/by-sa/4.0/"');
      expect(html, rule.id).toContain("by Wikipedia editors, licensed");
    }
  });

  it("has one h1 (the rule name), the summary as description and lead, and the four sections", () => {
    for (const rule of rules) {
      const html = rulePage(rule, CSS, SCRIPT);
      expect(html.match(/<h1[\s>]/g), rule.id).toHaveLength(1);
      expect(html).toContain(`<h1>${escapeHtml(rule.name)}</h1>`);
      expect(html).toContain(`<meta name="description" content="${escapeHtml(rule.summary)}" />`);
      expect(html).toContain(`<p class="lede">${escapeHtml(rule.summary)}</p>`);
      for (const h of [
        "What it looks like",
        "Why it reads as machine-written",
        "What Humanizer does",
        "Source",
      ]) {
        expect(html, `${rule.id}: ${h}`).toMatch(new RegExp(`</span>${h}</h2>`));
      }
      expect(html).toContain('<a href="/Humanizer/">Try it on your own text</a>');
      expect(html).toContain('<a href="/Humanizer/rules/">All rules</a>');
    }
  });

  it("says in plain words what Humanizer does, and labels weak rules", () => {
    const does = {
      fix: "Fixed automatically, and you can undo it.",
      suggestion: "Suggested; nothing changes until you accept it.",
      flag: "Marked for you to review; there is no automatic fix.",
    };
    for (const rule of rules) {
      const html = rulePage(rule, CSS, SCRIPT);
      expect(html, rule.id).toContain(does[rule.kind]);
      expect(html.includes("Weak signal: common in human writing too."), rule.id).toBe(
        rule.signal === "weak",
      );
    }
  });

  it("renders the examples by running the engine: changes as del/ins, flags marked", () => {
    const opener = rulePage(ruleById("chat-opener"), CSS, SCRIPT);
    expect(opener).toMatch(/<del>Great question! ?<\/del>/);
    const vocab = rulePage(ruleById("ai-vocabulary"), CSS, SCRIPT);
    expect(vocab).toContain("<ins>");
    const refusal = ruleById("refusal");
    const flagged = refusal.examples.flatMap((ex) => ex.flagged ?? []);
    const refusalHtml = rulePage(refusal, CSS, SCRIPT);
    for (const excerpt of flagged) {
      expect(refusalHtml).toContain(`<mark class="hit">${escapeHtml(excerpt)}</mark>`);
    }
    for (const rule of rules) {
      const html = rulePage(rule, CSS, SCRIPT);
      expect(html.match(/<div class="output">/g), rule.id).toHaveLength(rule.examples.length);
    }
  });

  it("gives every rule a plain title: whole, unique and under 70 characters", () => {
    const titles = rules.map(ruleTitle);
    expect(new Set(titles).size).toBe(rules.length);
    expect(rules.some((r) => r.signal === "weak")).toBe(true);
    for (const rule of rules) {
      const title = ruleTitle(rule);
      const sign = rule.signal === "weak" ? "a weak sign" : "a sign";
      expect(title).toBe(`${rule.name}: ${sign} of AI writing | Humanizer`);
      expect(title.length, title).toBeLessThanOrEqual(70);
      const html = rulePage(rule, CSS, SCRIPT);
      expect(html).toContain(`<title>${escapeHtml(title)}</title>`);
      expect(html).toContain(`<meta property="og:title" content="${escapeHtml(title)}" />`);
    }
  });

  it("links a reference to another rule by its name, so no page shows a bare rule id", () => {
    const opener = rulePage(ruleById("chat-opener"), CSS, SCRIPT);
    expect(opener).toContain('(see <a href="/Humanizer/rules/chat-preamble/">Chat preamble</a>)');
    for (const rule of rules) {
      const text = rulePage(rule, CSS, SCRIPT).replace(/<[^>]*>/g, "");
      for (const other of rules) {
        expect(text, `${rule.id} shows ${other.id}`).not.toMatch(
          new RegExp(`\\((see )?${other.id}\\)`),
        );
      }
    }
  });

  it("refuses a reference to a rule that does not exist", () => {
    const broken: Rule = { ...hostile, why: "Compare the other one (see no-such-rule)." };
    expect(() => rulePage(broken, CSS, SCRIPT)).toThrow(/no-such-rule/);
  });

  it("shows the legend once, under the examples heading, and not per example", () => {
    const html = rulePage(ruleById("chat-opener"), CSS, SCRIPT);
    const legend = "Struck through: removed. Underlined: added.";
    expect(html.split(legend)).toHaveLength(2);
    expect(html.indexOf(legend)).toBeGreaterThan(html.indexOf("What it looks like"));
    expect(html.indexOf(legend)).toBeLessThan(html.indexOf('<div class="frame example"'));
    expect(html).not.toContain('<section class="panel');
  });

  it("words the legend by rule kind", () => {
    const fix = ruleById("chat-opener");
    const suggestion = ruleById("superficial-ing");
    const flag = ruleById("refusal");
    expect([fix.kind, suggestion.kind, flag.kind]).toEqual(["fix", "suggestion", "flag"]);
    expect(rulePage(fix, CSS, SCRIPT)).toContain(
      "Struck through: removed. Underlined: added. Humanizer makes this change on its own, and you can undo it.",
    );
    expect(rulePage(suggestion, CSS, SCRIPT)).toContain(
      "Struck through: removed. Underlined: added. This is the text after you accept the suggestion.",
    );
    expect(rulePage(flag, CSS, SCRIPT)).toContain(
      "Underlined: what Humanizer marks for you to review.",
    );
  });
});

describe("rules index", () => {
  it("links every rule under the group for what Humanizer does, weak ones labelled", () => {
    const html = rulesIndexPage(rules, CSS, SCRIPT);
    expect(html).toContain("<title>Rules: every pattern Humanizer checks | Humanizer</title>");
    expect(html.match(/<h1[\s>]/g)).toHaveLength(1);
    expect(html).toContain("<h1>Rules</h1>");
    const groups = ["Fixed automatically", "Suggestions", "Worth a second look"];
    const at = groups.map((g) => html.indexOf(`</span>${g}</h2>`));
    expect(at.every((i) => i > 0)).toBe(true);
    expect([...at].sort((a, b) => a - b)).toEqual(at);
    const group = { fix: 0, suggestion: 1, flag: 2 };
    for (const rule of rules) {
      const link = html.indexOf(`<a href="/Humanizer/rules/${rule.id}/">`);
      expect(link, rule.id).toBeGreaterThan(at[group[rule.kind]] as number);
      const next = at[group[rule.kind] + 1];
      if (next !== undefined) expect(link, rule.id).toBeLessThan(next);
    }
    const weak = rules.filter((r) => r.signal === "weak").length;
    expect(html.match(/<span class="weak">weak signal<\/span>/g)).toHaveLength(weak);
    expect(html).toContain('href="https://en.wikipedia.org/wiki/Wikipedia:Signs_of_AI_writing"');
    expect(html).toContain('href="https://creativecommons.org/licenses/by-sa/4.0/"');
    expect(html).toMatch(/<h2 id="source-title">[\s\S]*Source<\/h2>/);
  });
});

describe("404 page", () => {
  it("uses absolute URLs, since GitHub Pages serves it at any missing path", () => {
    const html = notFoundPage(CSS, SCRIPT);
    expect(html).toContain("<h1>Page not found</h1>");
    for (const url of linksOf(html)) {
      expect(url, url).toMatch(/^(#|\/Humanizer\/|https:\/\/)/);
    }
    expect(html).toContain('<meta name="robots" content="noindex" />');
    expect(html).not.toContain('rel="canonical"');
  });
});

describe("sitemap", () => {
  it("lists the tool, the rules index and every rule page, nothing else", () => {
    const xml = sitemap(rules);
    expect(xml.startsWith('<?xml version="1.0" encoding="UTF-8"?>')).toBe(true);
    const locs = [...xml.matchAll(/<loc>([^<]*)<\/loc>/g)].map((m) => m[1]);
    expect(locs).toEqual([
      SITE_URL,
      `${SITE_URL}rules/`,
      ...rules.map((r) => `${SITE_URL}rules/${r.id}/`),
    ]);
    expect(SITE_URL).toBe("https://deays.github.io/Humanizer/");
  });
});

describe("content security policy", () => {
  const sha256 = (code: string) => `'sha256-${createHash("sha256").update(code).digest("base64")}'`;
  /** Inline scripts as the browser sees them: [attributes, text]. */
  const inline = (html: string) =>
    [...html.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script>/g)]
      .filter((m) => !/\ssrc=/.test(m[1] as string))
      .map((m) => ({ attrs: m[1] as string, code: m[2] as string }));
  const policyOf = (html: string) =>
    /<meta http-equiv="Content-Security-Policy" content="([^"]*)" \/>/.exec(html)?.[1] ?? "";

  it("builds the policy from the script hashes", () => {
    expect(contentSecurityPolicy(["'sha256-abc='"])).toBe(
      "default-src 'none'; script-src 'self' 'sha256-abc='; style-src 'self'; img-src 'self'; connect-src 'none'; base-uri 'none'; form-action 'none'; manifest-src 'self'",
    );
  });

  it("hashes every inline script a page runs; JSON-LD is data and needs none", () => {
    const tool = fillRuleMarkers(indexHtml, rules);
    for (const { path, html } of [...pages(), { path: "/Humanizer/", html: tool }]) {
      const secured = withCsp(html);
      const policy = policyOf(secured);
      expect(policy, path).toMatch(/^default-src 'none'; script-src 'self' 'sha256-/);
      const scripts = inline(secured);
      expect(scripts.length, path).toBeGreaterThan(0);
      for (const { attrs, code } of scripts) {
        if (attrs.includes('type="application/ld+json"')) {
          expect(policy, path).not.toContain(sha256(code));
          continue;
        }
        expect(attrs.trim(), path).toBe("");
        expect(policy, path).toContain(sha256(code));
      }
      // A meta policy covers only what comes after it.
      expect(secured.indexOf("Content-Security-Policy"), path).toBeLessThan(
        secured.indexOf("<script"),
      );
    }
  });

  it("gives every page the same policy: the theme snippet is the only inline script", () => {
    const policies = new Set(pages().map((p) => policyOf(withCsp(p.html))));
    policies.add(policyOf(withCsp(fillRuleMarkers(indexHtml, rules))));
    expect(policies.size).toBe(1);
  });

  it("is added at build time only, so the dev server page has none", () => {
    expect(indexHtml).not.toContain("Content-Security-Policy");
    for (const { path, html } of pages())
      expect(html, path).not.toContain("Content-Security-Policy");
  });

  it("keeps style attributes out of the markup, since style-src has no 'unsafe-inline'", () => {
    for (const { path, html } of [...pages(), { path: "/Humanizer/", html: indexHtml }]) {
      expect(html, path).not.toMatch(/\sstyle=/);
    }
  });
});

describe("every generated page", () => {
  it("links only to pages and files the build produces", () => {
    const produced = new Set(pages().map((p) => p.path));
    produced.add("/Humanizer/");
    const files = new Set([CSS, SCRIPT, ...publicFiles.map((f) => `/Humanizer/${f}`)]);
    // The tool page as the build writes it: Vite puts the base in front of these two.
    const tool = fillRuleMarkers(indexHtml, rules)
      .replace('src="/src/web/main.ts"', `src="${SCRIPT}"`)
      .replace('href="/favicon.svg"', 'href="/Humanizer/favicon.svg"');
    const all = [...pages(), { path: "/Humanizer/", html: tool }];
    for (const { path, html } of all) {
      for (const raw of linksOf(html)) {
        if (/^https:\/\/(?!deays\.github\.io\/)/.test(raw)) continue;
        const url = raw.replace("https://deays.github.io", "");
        const [target = "", fragment] = url.split("#");
        const where = target === "" ? path : target;
        if (target !== "" && !files.has(target)) {
          expect(produced.has(target), `${path} links to ${raw}`).toBe(true);
        }
        if (fragment) {
          const page = all.find((p) => p.path === where);
          expect(page?.html, `${path} links to ${raw}`).toContain(`id="${fragment}"`);
        }
      }
    }
  });

  it("shares the header, footer and no-flash theme script of index.html", () => {
    const header = squash(block(indexHtml, "header", "site-header"))
      .replace('href="#cli"', 'href="/Humanizer/#cli"')
      .replace('href="#about"', 'href="/Humanizer/#about"');
    const footer = squash(block(indexHtml, "footer", "site-footer"));
    for (const { path, html } of pages()) {
      expect(squash(block(html, "header", "site-header")), path).toBe(header);
      expect(squash(block(html, "footer", "site-footer")), path).toBe(footer);
      expect(themeSnippet(html), path).toBe(themeSnippet(indexHtml));
    }
  });

  it("is a whole accessible document: lang, unique title, landmarks, skip link, zoom allowed", () => {
    const titles = new Set<string>();
    for (const { path, html } of pages()) {
      expect(html, path).toContain('<html lang="en">');
      expect(html, path).toContain(
        '<meta name="viewport" content="width=device-width, initial-scale=1" />',
      );
      const title = /<title>([^<]*)<\/title>/.exec(html)?.[1] ?? "";
      expect(titles.has(title), title).toBe(false);
      titles.add(title);
      for (const tag of ["<header", "<nav", "<main", "<footer"]) expect(html, path).toContain(tag);
      expect(html, path).toContain('<a class="skip" href="#main">Skip to the content</a>');
      expect(html, path).toContain('<main id="main">');
      expect(html.match(/<h1[\s>]/g), path).toHaveLength(1);
      expect(html, path).toContain(`<link rel="stylesheet" href="${CSS}" />`);
      expect(html, path).toContain(`<script type="module" src="${SCRIPT}"></script>`);
      // The em dash rule's examples show the character on purpose; nothing else may.
      const outside = html.replace(/<div class="output">[\s\S]*?<\/div>/g, "");
      expect(outside, path).not.toContain("—");
    }
  });
});
