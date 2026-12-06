/**
 * Runs after `vite build`: writes a static page for every rule, the rules index, the 404 page and
 * the sitemap into dist/, so search engines get real content and not only the app shell. The
 * stylesheet and the theme script come from Vite's manifest, so the pages share the tool's
 * hashed files. Every page, the tool page included, then gets a Content Security Policy.
 */
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { rules } from "../src/rules/index.ts";
import { withCsp } from "../src/site/csp.ts";
import { BASE, notFoundPage, rulePage, rulesIndexPage, sitemap } from "../src/site/templates.ts";

interface Chunk {
  file: string;
  css?: string[];
  imports?: string[];
}

const dist = new URL("../dist/", import.meta.url);
const manifestUrl = new URL(".vite/manifest.json", dist);

let manifest: Record<string, Chunk>;
try {
  manifest = JSON.parse(readFileSync(manifestUrl, "utf8"));
} catch (e) {
  throw new Error(
    `Could not read ${fileURLToPath(manifestUrl)}. Run vite build first. (${String(e)})`,
  );
}

function chunk(key: string): Chunk {
  const found = manifest[key];
  if (!found) throw new Error(`The Vite manifest has no entry for ${key}.`);
  return found;
}

/** The CSS of a chunk and, through its imports, of every chunk it loads. */
function cssOf(key: string, seen = new Set<string>()): string[] {
  if (seen.has(key)) return [];
  seen.add(key);
  const found = chunk(key);
  return [...(found.css ?? []), ...(found.imports ?? []).flatMap((k) => cssOf(k, seen))];
}

const sheets = [...new Set(cssOf("index.html"))];
if (sheets.length !== 1) {
  throw new Error(
    `Expected exactly one stylesheet for index.html in the Vite manifest, found ${sheets.length}: ${sheets.join(", ") || "none"}.`,
  );
}
const cssHref = `${BASE}${sheets[0]}`;
const scriptHref = `${BASE}${chunk("src/web/theme.ts").file}`;

function write(path: string, content: string): void {
  const url = new URL(path, dist);
  mkdirSync(new URL(".", url), { recursive: true });
  writeFileSync(url, content);
}

for (const rule of rules) {
  if (!/^[a-z0-9-]+$/.test(rule.id))
    throw new Error(`Rule id ${JSON.stringify(rule.id)} is not a safe path segment.`);
}
// Every page gets the Content Security Policy, the tool page Vite wrote included.
write("index.html", withCsp(readFileSync(new URL("index.html", dist), "utf8")));
for (const rule of rules) {
  write(`rules/${rule.id}/index.html`, withCsp(rulePage(rule, cssHref, scriptHref, rules)));
}
write("rules/index.html", withCsp(rulesIndexPage(rules, cssHref, scriptHref)));
write("404.html", withCsp(notFoundPage(cssHref, scriptHref)));
write("sitemap.xml", sitemap(rules));

console.log(
  `Wrote ${rules.length} rule pages, the rules index, 404.html and sitemap.xml, and added the Content Security Policy to every page.`,
);
