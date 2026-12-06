import { defineConfig, type Plugin } from "vite";
import { rules } from "./src/rules/index.ts";
import { fillRuleMarkers } from "./src/web/static-html.ts";

/** Writes the rule examples and the rule count into index.html, in dev and in the build. */
function ruleSample(): Plugin {
  return {
    name: "humanizer-rule-sample",
    transformIndexHtml: {
      order: "pre",
      handler: (html) => fillRuleMarkers(html, rules),
    },
  };
}

export default defineConfig({
  base: "/Humanizer/",
  // The theme script is its own entry: the rule pages scripts/build-pages.ts writes load only it.
  input: { index: "index.html", theme: "src/web/theme.ts" },
  // No modulepreload polyfill: it fetches modules, which the pages' connect-src 'none' blocks.
  build: { manifest: true, modulePreload: { polyfill: false } },
  plugins: [ruleSample()],
});
