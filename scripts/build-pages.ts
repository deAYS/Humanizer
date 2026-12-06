/**
 * Runs after `vite build`: writes a static page for every rule, the rules index, the 404 page and
 * the sitemap into dist/, so search engines get real content and not only the app shell. The
 * stylesheet and the theme script come from Vite's manifest, so the pages share the tool's
 * hashed files.
 */
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { rules } from "../src/rules/index.ts";
import { BASE, notFoundPage, rulePage, rulesIndexPage, sitemap } from "../src/site/templates.ts";

interface Chunk {
  file: string;
  css?: string[];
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

const css = chunk("index.html").css?.[0];
if (!css) throw new Error("The Vite manifest lists no stylesheet for index.html.");
const cssHref = `${BASE}${css}`;
const scriptHref = `${BASE}${chunk("src/web/theme.ts").file}`;

function write(path: string, content: string): void {
  const url = new URL(path, dist);
  mkdirSync(new URL(".", url), { recursive: true });
  writeFileSync(url, content);
}

for (const rule of rules) write(`rules/${rule.id}/index.html`, rulePage(rule, cssHref, scriptHref));
write("rules/index.html", rulesIndexPage(rules, cssHref, scriptHref));
write("404.html", notFoundPage(cssHref, scriptHref));
write("sitemap.xml", sitemap(rules));

console.log(`Wrote ${rules.length} rule pages, the rules index, 404.html and sitemap.xml.`);
