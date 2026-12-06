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
  build: { manifest: true },
  plugins: [ruleSample()],
});
