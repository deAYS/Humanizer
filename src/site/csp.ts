import { createHash } from "node:crypto";

/**
 * The Content Security Policy for the built pages, added as a meta element by
 * scripts/build-pages.ts. The dev server page gets none: in dev, Vite adds the styles as inline
 * style elements, which this policy would block.
 * Scripts and styles load only from the site itself; the one inline script, the theme snippet
 * in the head, is allowed by its hash. JSON-LD blocks are data, not run, so they need no hash.
 */

const SCRIPT = /<script\b([^>]*)>([\s\S]*?)<\/script>/g;

/** The text of every inline script the browser runs: no src, and no data type such as JSON-LD. */
export function inlineScripts(html: string): string[] {
  const out: string[] = [];
  for (const m of html.matchAll(SCRIPT)) {
    const attrs = m[1] as string;
    if (/\ssrc=/.test(attrs)) continue;
    const type = /\stype="([^"]*)"/.exec(attrs)?.[1]?.toLowerCase();
    if (type !== undefined && type !== "module" && type !== "text/javascript") continue;
    out.push(m[2] as string);
  }
  return out;
}

/** A CSP hash source for a script's exact text. */
export function scriptHash(code: string): string {
  return `'sha256-${createHash("sha256").update(code, "utf8").digest("base64")}'`;
}

export function contentSecurityPolicy(scriptHashes: readonly string[]): string {
  return [
    "default-src 'none'",
    ["script-src 'self'", ...scriptHashes].join(" "),
    "style-src 'self'",
    "img-src 'self'",
    "connect-src 'none'",
    "base-uri 'none'",
    "form-action 'none'",
    "manifest-src 'self'",
  ].join("; ");
}

const CHARSET = '<meta charset="utf-8" />';

/**
 * The page with its policy as the first element after the charset, ahead of every script: a meta
 * policy covers only what comes after it.
 */
export function withCsp(html: string): string {
  if (!html.includes(CHARSET))
    throw new Error(`The page has no ${CHARSET} to put the policy after.`);
  if (html.includes("Content-Security-Policy")) throw new Error("The page already has a policy.");
  const hashes = [...new Set(inlineScripts(html).map(scriptHash))];
  const meta = `<meta http-equiv="Content-Security-Policy" content="${contentSecurityPolicy(hashes)}" />`;
  return html.replace(CHARSET, `${CHARSET}\n    ${meta}`);
}
