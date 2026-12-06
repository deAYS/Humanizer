import type { Example, FindingKind, Rule, Segment, Span } from "../core/index.ts";
import { acceptAll, analyze, apply } from "../core/index.ts";
import { mergeSpans } from "../core/text-model.ts";
import { escapeHtml } from "../web/static-html.ts";

/**
 * The static pages written after the Vite build: one per rule, the rules index, the 404 page and
 * the sitemap. Pure functions from rule data to text, so they can be tested without a build.
 * Every rule string is escaped: rule text quotes the very patterns it describes.
 */

const ORIGIN = "https://deays.github.io";
export const BASE = "/Humanizer/";
/** The site's home, exact case: GitHub Pages paths are case-sensitive. */
export const SITE_URL = `${ORIGIN}${BASE}`;
const RULES = `${BASE}rules/`;
const WIKI = "https://en.wikipedia.org/wiki/Wikipedia:Signs_of_AI_writing";
const CC_BY_SA = "https://creativecommons.org/licenses/by-sa/4.0/";
const REPO = "https://github.com/deAYS/Humanizer";

const TITLE_MAX = 70;
const TITLE_SUFFIX = " | Humanizer";

const rulePath = (id: string) => `${RULES}${encodeURIComponent(id)}/`;
const esc = escapeHtml;

/* ---- Shared parts ---------------------------------------------------------------------- */

// The last backslash goes in as a substitution: in a raw string it would escape the backtick.
const WORDMARK = String.raw` _   _ _   _ __  __    _    _   _ ___ __________ ____
| | | | | | |  \/  |  / \  | \ | |_ _|__  / ____|  _ \
| |_| | | | | |\/| | / _ \ |  \| || |  / /|  _| | |_) |
|  _  | |_| | |  | |/ ___ \| |\  || | / /_| |___|  _ <
|_| |_|\___/|_|  |_/_/   \_\_| \_|___/____|_____|_| \_${"\\"}`;

/** The same inline script as index.html: sets the theme before first paint. */
const THEME_SNIPPET = `
      // Sets the theme before first paint: the saved choice, else the system setting.
      (() => {
        let theme = null;
        try {
          theme = localStorage.getItem("humanizer-theme");
        } catch {
          // Storage is off: fall back to the system setting.
        }
        if (theme !== "light" && theme !== "dark") {
          theme = window.matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light";
        }
        document.documentElement.setAttribute("data-theme", theme);
      })();
    `;

const HEADER = `<header class="site-header">
      <div class="wrap header-row">
        <a class="home" href="${BASE}">
          <span class="sr-only">Humanizer home</span>
          <pre class="wordmark" aria-hidden="true">
${esc(WORDMARK)}</pre>
          <span class="wordmark-text" aria-hidden="true">HUMANIZER</span>
        </a>
        <nav class="site-nav" aria-label="Main">
          <ul>
            <li><a href="${RULES}">Rules</a></li>
            <li><a href="${BASE}#cli">Command line</a></li>
            <li><a href="${REPO}">Source</a></li>
          </ul>
        </nav>
        <button type="button" class="theme-toggle" id="theme-toggle" hidden>
          <span class="when-light"><span aria-hidden="true">[ dark ]</span><span class="sr-only">Switch to dark theme</span></span>
          <span class="when-dark"><span aria-hidden="true">[ light ]</span><span class="sr-only">Switch to light theme</span></span>
        </button>
      </div>
    </header>`;

const FOOTER = `<footer class="site-footer">
      <div class="wrap">
        <ul class="footer-row">
          <li>Humanizer</li>
          <li><a href="${REPO}">Source on GitHub</a></li>
          <li>MIT and CC BY-SA 4.0</li>
          <li><a href="${REPO}/issues/new">Report a problem</a></li>
        </ul>
      </div>
    </footer>`;

/** The two links that close a rule page and the 404 page. */
const ONWARD = `<ul class="page-links">
            <li><a href="${BASE}">Try it on your own text</a></li>
            <li><a href="${RULES}">All rules</a></li>
          </ul>`;

const hash = '<span class="hash" aria-hidden="true">## </span>';

/** JSON for a script element: "<" escaped, so rule text cannot close the element. */
function jsonLd(data: unknown): string {
  return JSON.stringify(data).replace(/</g, "\\u003c");
}

interface Page {
  title: string;
  description: string;
  /** Absolute URL, or null for a page search engines should skip. */
  canonical: string | null;
  ogType: "website" | "article";
  structured?: unknown;
  cssHref: string;
  scriptHref: string;
  main: string;
}

function page(p: Page): string {
  const title = esc(p.title);
  const description = esc(p.description);
  const indexing = p.canonical
    ? `<link rel="canonical" href="${esc(p.canonical)}" />`
    : '<meta name="robots" content="noindex" />';
  const ogUrl = p.canonical ? `\n    <meta property="og:url" content="${esc(p.canonical)}" />` : "";
  const structured =
    p.structured === undefined
      ? ""
      : `\n    <script type="application/ld+json">${jsonLd(p.structured)}</script>`;
  return `<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1" />
    <title>${title}</title>
    <meta name="description" content="${description}" />
    ${indexing}
    <meta name="color-scheme" content="light dark" />
    <meta property="og:type" content="${p.ogType}" />
    <meta property="og:site_name" content="Humanizer" />
    <meta property="og:title" content="${title}" />
    <meta property="og:description" content="${description}" />${ogUrl}
    <meta name="twitter:card" content="summary" />
    <link rel="icon" href="${BASE}favicon.svg" type="image/svg+xml" />
    <script>${THEME_SNIPPET}</script>${structured}
    <link rel="stylesheet" href="${esc(p.cssHref)}" />
    <script type="module" src="${esc(p.scriptHref)}"></script>
  </head>
  <body>
    <a class="skip" href="#main">Skip to the content</a>

    ${HEADER}

    <main id="main">
      <div class="wrap">
        ${p.main}
      </div>
    </main>

    ${FOOTER}
  </body>
</html>
`;
}

/* ---- Rule pages ------------------------------------------------------------------------ */

/** Cut points that end a clause: commas and semicolons, and before "such as" and the like. */
function clauseEnds(text: string): number[] {
  const out: number[] = [];
  let quoted = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (ch === '"') quoted = !quoted;
    if (quoted) continue;
    if (ch === "," || ch === ";") out.push(i);
    for (const w of [" such as ", " as in ", " where ", " instead of "]) {
      if (text.startsWith(w, i)) out.push(i);
    }
  }
  return out;
}

/** Words a cut title should not end on. */
const DANGLING = /\s+(?:a|an|the|in|of|or|to|and|with|at|as|for|by|that|is|was|than|so)$/i;

/** `text` shortened to `room` characters at a clause end, else at a word with an ellipsis. */
function shorten(text: string, room: number): string {
  if (text.length <= room) return text;
  const ends = clauseEnds(text).filter((i) => i <= room && i >= (room * 2) / 3);
  const end = ends.at(-1);
  if (end !== undefined) return text.slice(0, end).replace(/[\s,;:]+$/, "");
  let cut = text.slice(0, room - 1);
  cut = cut.slice(0, cut.lastIndexOf(" "));
  // Never leave a quotation open.
  if ((cut.match(/"/g) ?? []).length % 2 === 1) cut = cut.slice(0, cut.lastIndexOf('"'));
  let prev = "";
  while (prev !== cut) {
    prev = cut;
    cut = cut.replace(/[\s,;:]+$/, "").replace(DANGLING, "");
  }
  return `${cut}…`;
}

/** "{name}: {summary}" for the title element, shortened so the whole stays under 70 characters. */
export function ruleTitle(rule: Rule): string {
  const lead = `${rule.name}: `;
  const summary = rule.summary.replace(/\.$/, "");
  return `${lead}${shorten(summary, TITLE_MAX - TITLE_SUFFIX.length - lead.length)}${TITLE_SUFFIX}`;
}

const DOES: Record<FindingKind, string> = {
  fix: "Fixed automatically, and you can undo it.",
  suggestion: "Suggested; nothing changes until you accept it.",
  flag: "Marked for you to review; there is no automatic fix.",
};

const WEAK_LINE = "Weak signal: common in human writing too.";

function segmentHtml(s: Segment): string {
  if (s.type === "del") return `<del>${esc(s.text)}</del>`;
  if (s.type === "ins") return `<ins>${esc(s.text)}</ins>`;
  return esc(s.text);
}

function marked(text: string, spans: readonly Span[]): string {
  let out = "";
  let pos = 0;
  for (const s of mergeSpans(spans)) {
    out += esc(text.slice(pos, s.start));
    out += `<mark class="hit">${esc(text.slice(s.start, s.end))}</mark>`;
    pos = s.end;
  }
  return out + esc(text.slice(pos));
}

/**
 * One example, run through the engine with only its own rule: every fix and the first option of
 * every suggestion applied, as the rule tests check it. Changes show as <del> and <ins>; findings
 * without a change (flags) are marked in the text, the way the tool underlines them.
 */
function exampleHtml(rule: Rule, ex: Example, n: number): string {
  const analysis = analyze(ex.input, [rule]);
  const result = apply(analysis, acceptAll(analysis));
  let text: string;
  const notes: string[] = [];
  if (result.applied.length > 0) {
    text = result.segments.map(segmentHtml).join("");
    const types = new Set(result.segments.map((s) => s.type));
    if (types.has("del")) notes.push("Struck through: removed.");
    if (types.has("ins")) notes.push("Underlined: added.");
    const applied = new Set(result.applied);
    const allFixes = analysis.findings.every((f) => !applied.has(f.id) || f.kind === "fix");
    notes.push(
      allFixes
        ? "Humanizer makes this change on its own."
        : "This is the text after you accept the suggestion.",
    );
  } else if (analysis.findings.length > 0) {
    text = marked(
      ex.input,
      analysis.findings.map((f) => f.span),
    );
    notes.push("Underlined: what Humanizer marks for you to review.");
  } else {
    text = esc(ex.input);
    notes.push("Nothing here matches, so Humanizer leaves it as it is.");
  }
  const id = `example-${n}`;
  return `<section class="panel example" aria-labelledby="${id}">
              <div class="frame-top">
                <span class="frame-corner" aria-hidden="true">+--</span>
                <h3 class="panel-title" id="${id}">Example ${n}</h3>
                <span class="frame-fill" aria-hidden="true"></span>
                <span class="frame-end" aria-hidden="true">+</span>
              </div>
              <div class="panel-body">
                <span class="bar" aria-hidden="true"></span>
                <span class="bar bar-end" aria-hidden="true"></span>
                <div class="output">${text}</div>
                <p class="note">${notes.join(" ")}</p>
              </div>
              <div class="frame-bottom" aria-hidden="true">
                <span>+</span><span class="frame-fill"></span><span>+</span>
              </div>
            </section>`;
}

function paragraphs(text: string): string {
  return text
    .split(/\n\s*\n/)
    .map((p) => `<p>${esc(p.trim())}</p>`)
    .join("\n          ");
}

/** The page for one rule, at /Humanizer/rules/{id}/. */
export function rulePage(rule: Rule, cssHref: string, scriptHref: string): string {
  const url = `${ORIGIN}${rulePath(rule.id)}`;
  const examples = rule.examples
    .map((ex, i) => exampleHtml(rule, ex, i + 1))
    .join("\n            ");
  const weak = rule.signal === "weak" ? `\n            <p>${WEAK_LINE}</p>` : "";
  return page({
    title: ruleTitle(rule),
    description: rule.summary,
    canonical: url,
    ogType: "article",
    structured: {
      "@context": "https://schema.org",
      "@type": "BreadcrumbList",
      itemListElement: [
        { "@type": "ListItem", position: 1, name: "Humanizer", item: SITE_URL },
        { "@type": "ListItem", position: 2, name: "Rules", item: `${ORIGIN}${RULES}` },
        { "@type": "ListItem", position: 3, name: rule.name, item: url },
      ],
    },
    cssHref,
    scriptHref,
    main: `<article class="page">
          <div class="intro">
            <h1>${esc(rule.name)}</h1>
            <p class="lede">${esc(rule.summary)}</p>
          </div>

          <section class="doc doc-examples" aria-labelledby="examples-title">
            <h2 id="examples-title">${hash}What it looks like</h2>
            ${examples}
          </section>

          <section class="doc" aria-labelledby="why-title">
            <h2 id="why-title">${hash}Why it reads as machine-written</h2>
            ${paragraphs(rule.why)}
          </section>

          <section class="doc" aria-labelledby="does-title">
            <h2 id="does-title">${hash}What Humanizer does</h2>
            <p>${DOES[rule.kind]}</p>${weak}
          </section>

          <section class="doc doc-credits" aria-labelledby="source-title">
            <h2 id="source-title">${hash}Source</h2>
            <p>
              This rule adapts material from <a href="${WIKI}">Signs of AI writing</a>
              by Wikipedia editors, licensed <a href="${CC_BY_SA}">CC BY-SA 4.0</a>.
              The rule data in this project carries the same licence.
            </p>
          </section>

          ${ONWARD}
        </article>`,
  });
}

/* ---- Rules index ----------------------------------------------------------------------- */

const GROUPS: { kind: FindingKind; id: string; title: string; note: string }[] = [
  {
    kind: "fix",
    id: "fixed",
    title: "Fixed automatically",
    note: "Humanizer removes these on its own, and you can undo each one.",
  },
  {
    kind: "suggestion",
    id: "suggestions",
    title: "Suggestions",
    note: "Humanizer offers an edit; nothing changes until you accept it.",
  },
  {
    kind: "flag",
    id: "review",
    title: "Worth a second look",
    note: "Humanizer marks these for you to review; there is no automatic fix.",
  },
];

/** Every rule, grouped by what Humanizer does when it finds one, at /Humanizer/rules/. */
export function rulesIndexPage(
  ruleSet: readonly Rule[],
  cssHref: string,
  scriptHref: string,
): string {
  const groups = GROUPS.map((g) => {
    const items = ruleSet
      .filter((r) => r.kind === g.kind)
      .map((r) => {
        const weak = r.signal === "weak" ? ' <span class="weak">weak signal</span>' : "";
        return `<div><dt><a href="${rulePath(r.id)}">${esc(r.name)}</a>${weak}</dt><dd>${esc(r.summary)}</dd></div>`;
      });
    if (items.length === 0) return "";
    return `<section class="doc" aria-labelledby="${g.id}-title">
            <h2 id="${g.id}-title">${hash}${g.title}</h2>
            <p class="group-note">${g.note}</p>
            <dl class="rule-list">
              ${items.join("\n              ")}
            </dl>
          </section>`;
  });
  return page({
    title: "Rules: every pattern Humanizer checks | Humanizer",
    description:
      "Every pattern Humanizer checks, from chatbot openers to stray em dashes, with examples and what the tool does about each one.",
    canonical: `${ORIGIN}${RULES}`,
    ogType: "website",
    cssHref,
    scriptHref,
    main: `<div class="page">
          <div class="intro">
            <h1>Rules</h1>
            <p class="lede">
              Humanizer checks for these ${ruleSet.length} habits; each page shows examples and
              explains why the habit reads as machine-written.
            </p>
            <p class="weak-note">
              weak signal: common in human writing too. It counts for more when other patterns
              are present.
            </p>
          </div>

          ${groups.filter(Boolean).join("\n\n          ")}
        </div>`,
  });
}

/* ---- 404 and sitemap ------------------------------------------------------------------- */

/** GitHub Pages serves this at any missing path, so every URL in it is absolute. */
export function notFoundPage(cssHref: string, scriptHref: string): string {
  return page({
    title: "Page not found | Humanizer",
    description: "There is no page at this address.",
    canonical: null,
    ogType: "website",
    cssHref,
    scriptHref,
    main: `<div class="page">
          <div class="intro">
            <h1>Page not found</h1>
            <p class="lede">There is no page at this address; the link may be old or mistyped.</p>
          </div>

          ${ONWARD}
        </div>`,
  });
}

/** The tool, the rules index and every rule page. */
export function sitemap(ruleSet: readonly Rule[]): string {
  const urls = [SITE_URL, `${ORIGIN}${RULES}`, ...ruleSet.map((r) => `${ORIGIN}${rulePath(r.id)}`)];
  const entries = urls.map((u) => `  <url><loc>${esc(u)}</loc></url>`).join("\n");
  return `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
${entries}
</urlset>
`;
}
