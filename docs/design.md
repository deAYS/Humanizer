# Humanizer design

Status: accepted, 2026-12-06. This file records what the project is, what it is not, and why each major decision went the way it did. Update it when a decision changes.

## What it is

Humanizer finds the writing patterns that make text read as machine-written, fixes the ones that can be fixed without changing meaning, and points at the rest so a person can rewrite them.

It works like a style linter for prose (proselint and Vale are the closest relatives), with rules for the habits chatbots leave in text. You paste text and get back a cleaned version, a list of what changed and why, and a list of sentences worth a second look.

People who use it:

- someone who drafted an email, post, or report with a chatbot and wants it to stop sounding like one
- an editor or teacher who wants to see which patterns a text leans on
- a developer who wants the same check in a script or CI job

## What it is not

- It is not a detector. It does not say whether a person or a model wrote the text.
- It does not promise to get text past AI detectors, and the site says so near the top. Detectors look at statistical features that this tool is not designed to change.
- It does not rewrite text with a language model. Every change comes from a rule a person can read.

Anti-goals, things that would make the project a failure even if the code works:

- changing meaning without the user choosing it (a wrong synonym in an email the user sends without reading)
- editing code or URLs
- claims about detection, accuracy, or users that we cannot back up

## Approaches considered

1. **Rule engine in the browser, plus a CLI (picked).** Deterministic rules, no network, no API key. Free to host on GitHub Pages, the text never leaves the device, and every change can be explained. Limit: it cannot restructure a paragraph, so much of its output is suggestions and flags rather than rewrites.
2. **LLM rewrite with the user's own API key.** Best rewrite quality. Most people do not have an API key, each run costs money, and the text leaves the device. Rejected for v1. The "copy rewrite prompt" button (below) covers the same need without a key.
3. **Browser extension.** Convenient inside Gmail or Docs once installed, but needs store review and broad page permissions. A later wrapper around the same core, not a starting point.
4. **Model running locally in the browser (WebGPU).** Private, but a large download, slow on most laptops, unavailable on many phones.

## Findings

The engine runs once per input and returns a list of findings. Each finding has a kind:

| Kind       | Applied by default            | Examples                                                                                                                                             |
| ---------- | ----------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------- |
| fix        | yes, each one can be reverted | openers that praise the question, "As an AI language model", leftover citation markers such as `oaicite`                                             |
| suggestion | no, one click to accept       | "serves as" to "is", "delve into" to "look at", a spaced em dash to a comma or a period, "Additionally," at the start of a sentence, chatbot closers |
| flag       | no fix exists                 | inflated significance, vague attribution, negative parallelism, rule of three, unfilled placeholders                                                 |

Only edits that cannot change meaning are fixes. Anything that depends on context (word swaps, punctuation, cutting a clause) is a suggestion.

Each finding also has a signal strength taken from its rule:

- **strong**: listed by the source as a current, reliable pattern
- **weak**: listed as historical, or as a weak signal on its own (em dashes, transition words, "In conclusion")

The interface lists strong findings first and labels weak ones. There is no overall score: a number would read as a detection probability, which this tool cannot give.

### Applying edits

Edits are `{ start, end, replacement }` against the original input, plus an optional `capitalizeNext` flag. The output is computed from the original input and the set of chosen edits:

1. Take the fixes the user has not reverted and the suggestions the user accepted (with the option they picked).
2. Sort by start. When two chosen edits overlap, the earlier one wins and the later one is reported back as blocked, so the interface can say "conflicts with [4]" instead of dropping it silently.
3. Apply in one pass.
4. For each applied edit with `capitalizeNext`, uppercase the first letter that follows it in the output. Doing this after the edits, instead of inside them, keeps "Additionally, delve into" from producing two overlapping edits.
5. Collapse the double spaces and empty lines that deletions leave behind.

Accept, Ignore and Revert only change the chosen set. The engine does not run again, so finding numbers stay stable until the input changes. Findings whose span sits inside text a chosen edit deletes are marked as covered and hidden.

Invariants with tests:

- applying the default edits to their own output finds no further fixes (openers are removed in a loop, so "Great question! You're absolutely right. Here is" loses both in one run)
- protected spans come out byte for byte identical
- text with no findings comes out unchanged

## Rules

Each rule is data: an id, a category, a kind, a signal strength, a short explanation, the patterns it matches, the replacement options, and worked examples. The examples are also the rule's tests. Most rules are phrase lists compiled to regular expressions. A few that need counting or structure (rule of three, heavy bold, title-case headings, AI-vocabulary clusters) run a small function instead.

The rule set is based on the Wikipedia page [Signs of AI writing](https://en.wikipedia.org/wiki/Wikipedia:Signs_of_AI_writing), read on 2026-12-06. Two cautions from that page shape the rules:

- AI vocabulary should be read literally. "Delve" is a signal, its synonyms are not. Words with common literal meanings (landscape, foster, underscore, key, robust) are never replaced, and are flagged only when several distinct ones appear close together.
- Human writing uses plain "is" and "has", "in order to", "the fact that". The tool never removes those, because removing them would make text read more like a model.

Rule data adapted from Wikipedia is licensed CC BY-SA 4.0, kept in `src/rules/` with its own licence file. Every page that shows rule content carries the attribution. The code is MIT.

## Text model

Input is treated as plain text that may contain Markdown. Output keeps the Markdown as it was; the result pane shows the raw text, not rendered Markdown.

Before any rule runs, the engine marks protected spans, which no rule reads or edits:

- fenced code blocks, indented code blocks (four spaces or a tab after a blank line, unless they carry on a list item) and inline code
- URLs and email addresses (one rule may remove tracking parameters such as `utm_source=chatgpt.com`; it is the only rule allowed inside a URL)
- YAML front matter at the start of the text

Quoted text is not protected. A chatbot often wraps the very draft the user wants fixed in quotes, and an unmatched quote mark would otherwise lock the rest of the document. Quoted speech is covered by the anti-goal instead: nothing inside quotes is a fix, only a suggestion or a flag.

The remaining prose is split into paragraphs and sentences. The sentence splitter handles abbreviations (Dr., U.S., e.g.), decimals, initials and ellipses, and has its own tests.

## Interface

The page at the root of the site is the tool itself. It runs in the browser and makes no network requests after loading: no analytics, no third-party fonts, no third-party scripts.

- Input on the left, result on the right; stacked on phones.
- The result shows changes inline with `<del>` and `<ins>` elements, styled with strike-through and underline. A toggle shows the clean text instead. Copy always copies the clean text.
- Each suggestion and flag gets a footnote marker in the text, `[3]`, that links to its row in the findings list. The marker has an accessible name ("finding 3"). Each row shows the reason, the options, and Accept or Ignore (Revert for fixes).
- Buttons: copy result, accept all suggestions, copy rewrite prompt.
- "Copy rewrite prompt" builds a prompt with the flagged sentences and what is wrong with each, for people who want a chatbot to do the rewrite. It copies to the clipboard and sends nothing.
- States: empty (what to paste, and a sample to load), checking (shown for long texts), error (the engine threw: the message and a link to open an issue), nothing found.
- Optional "straighten quotes" setting, off by default, because curly quotes are what word processors produce. It never touches protected spans.

## Visual direction

The owner set one constraint: the theme is ASCII. Plain ASCII characters, not Unicode box-drawing, so frames look the same in any font and screen readers do not announce box glyphs.

- Frames, dividers and buttons are drawn with `+`, `-`, `|`, `=` and `[ ]`. Decorative frames are `aria-hidden`; structure comes from HTML landmarks and headings.
- Type: the system monospace stack (`ui-monospace`, `SFMono-Regular`, `Menlo`, `Consolas`, `monospace`). Monospace is what makes ASCII art line up, and using the system font avoids a font download.
- Light palette: background `#f6f3ec`, text `#1b1a17`, secondary text `#57534a`, one accent `#a8400c` used only for changes and the focused finding.
- Dark palette, following the system setting with a manual toggle: background `#15140f`, text `#ece8dd`, secondary text `#a9a396`, accent `#ff9a52`.
- All text pairs meet WCAG AA, checked with a contrast tool before release.
- On narrow screens the ASCII frames shrink to a single divider line instead of overflowing.
- Motion: hover and focus states only.

## Site

Hosted on GitHub Pages at `https://deays.github.io/Humanizer/` (the path is case-sensitive; every internal link and canonical URL includes `/Humanizer/`).

- `/` the tool, then short sections: what it checks, what it does not do, command-line use, sources and credits
- `/rules/` every rule with its explanation
- `/rules/<id>/` one page per rule: the pattern, why it reads as machine-written, before and after examples, source and licence. A Node script generates these pages from the rule data after the Vite build, so search engines index real content instead of an empty app shell.
- `sitemap.xml`, `robots.txt`, a 404 page, canonical URLs, Open Graph tags, and JSON-LD `SoftwareApplication` data

Search phrases the site is written for, based on what similar projects use in their names and descriptions (search volume not measured): AI humanizer, humanize AI text, free AI humanizer, remove AI writing patterns, signs of AI writing, AI writing checker, ChatGPT words to avoid, remove em dashes from ChatGPT text, private offline AI humanizer. People searching "AI humanizer" partly want detector bypass; the page answers that directly instead of ignoring it.

## Command line

Same engine, same rules.

```
humanizer notes.md                   list findings
humanizer --fix notes.md             print the text with fixes applied
humanizer --fix --accept notes.md    also accept the first option of every suggestion
humanizer --json notes.md            findings as JSON
humanizer --check notes.md           exit 1 if any strong finding remains
humanizer --check=all notes.md       exit 1 on any finding
```

With no file argument it reads standard input.

Install: `npm install -g https://github.com/deAYS/Humanizer/releases/latest/download/humanizer.tgz`. Each `v*` tag runs `release.yml`, which tests, compiles the CLI with `tsc` and attaches the packed tarball to a GitHub release, so installing needs no build step. (Installing straight from the git repository is not offered: npm builds git dependencies in a nested install that breaks under `-g`.) Requires Node 22.18 or newer, enforced through `engines`. CI runs the tests on Node 22 and 24.

## Stack

- TypeScript, no runtime dependencies in the engine
- Vite for the web build, Vitest for tests, Biome for lint and format
- GitHub Actions: typecheck, lint, test and build on every pull request; deploy to Pages on `main`
- Changes land through pull requests that must pass CI before merge

## Left open

- Languages other than English. Rules are data, so a language can be added as a folder of rules plus a sentence splitter.
- A browser extension built on the same core.
- An npm release. Until then the CLI installs from GitHub.
