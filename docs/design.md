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

The tool is a workspace that fits one screen, modelled on terminal apps such as lazygit and btop. The first version stacked input, result and findings down the page, so working through findings meant scrolling between a marker in the text and its row far below. The workspace removes that.

```
humanizer  finds chatbot habits in your text...   Rules  CLI  Source  About  [ dark ]
╭─ text ─ [ edit ] [ review ] ── [ changes ] ─╮ ╭─ findings 2/25 ───────────────────╮
│ Planning an offsite serves as a testament   │ │ [ all 25 ] [ fixes 1 ]            │
│ to how much a company values its people.    │ │ [ suggestions 16 ] [ review 8 ]   │
│ We'll delve into the steps that matter.     │ │   fixed       "Great question!"   │
│                                             │ │ > suggestion  "serves as a"       │
│                                             │ │   review      "serves as a test…" │
│                                             │ ├───────────────────────────────────┤
│                                             │ │ "Serves as" for "is"              │
│                                             │ │ "Serves as" is a roundabout way   │
│                                             │ │ to say "is".                      │
│                                             │ │ [ 1 is ] [ i ignore ]             │
╰─────────────────────────────────────────────╯ ╰───────────────────────────────────╯
 1 fixed, 16 suggestions, 8 to review    [ c copy result ] [ accept all ] [ ? keys ]
```

- **One screen.** From 900px wide and 500px tall (a 1280 by 720 laptop leaves about 590px), the header, the two panes and a status bar fill the window (`100dvh`), and the page does not scroll while you work; each pane scrolls on its own (`overflow: auto`, `overscroll-behavior: contain`). Panes are revealed with `scrollTo` from computed offsets, never `scrollIntoView`, so the page never moves. The explanations (what it does, what it checks, what it does not do, command line, credits) sit below the workspace for people who scroll on purpose; the header's About link goes there.
- **Header.** One line: the name, a short description ("finds chatbot habits in your text and fixes the safe ones. Runs in your browser."), then Rules, CLI, Source, About and the theme button. When the line runs out of room the description goes first.
- **Text pane.** Two modes in its title, edit and review. An empty pane opens in edit mode with the example button. Pasting into the empty box, loading the example, the review button, Esc or Ctrl/Cmd+Enter check the text and switch to review.
- **Review shows the clean text.** Removed words are left out and changed words have a solid underline. The selected finding's removal and addition are shown inline, struck through and underlined; a `[ changes ]` toggle shows every removal and addition. Open findings are marked by underline style, never by colour alone: suggestions dashed in the accent, flags dotted in the secondary colour. The selected finding gets the accent wash. Prose is 16px with a line height of 1.7, at most about 72 characters a line.
- **Edit mode edits the result, not the original.** Entering edit puts the clean result (what Copy result copies, before quote straightening) in the textarea, so accepted changes stay as text. Nothing is checked while typing; the findings pane dims and says "Checks when you finish editing. Esc returns to review." Leaving edit checks the edited text again. Ignored findings stay ignored across checks (matched by rule and words). Undo for accepted suggestions does not survive an edit, since they are now part of the text; leaving edit without a change brings review back as it was, undo included. Edit opens at the same scroll position as review; a double click in review opens it with the caret at the word clicked.
- **Findings pane.** A list of one-line rows in text order (tag, matched words, rule name cut short with an ellipsis), so nothing moves under the pointer, and a fixed details area at the bottom for the selected finding: rule name linked to its page, message, the weak-signal note when weak, and its actions (`[ 1 is ]`, `[ u undo ]`, `[ i ignore ]`). The tag says what happened: fixed, undone, suggestion, accepted, conflict, review, ignored. Filter tabs with counts sit on a second line inside the pane: all, fixes, suggestions, review. The title shows the position, `3/25`.
- **Linked selection.** Clicking a highlight selects its row and scrolls the list to it (a highlight shared by several findings selects the next one on each click); selecting a row centres its highlight in the text pane.
- **Keyboard.** Shortcuts work only with no Ctrl, Cmd or Alt held, outside IME composition, and when focus is not in a field (input, textarea, select or contenteditable, read-only ones included). Letters are read from `event.key`, with `event.code` as the fallback on layouts without Latin letters; `?` from `event.key` only. `j`/`k` or the arrow keys move between findings, `1`-`3` pick an option, `a` picks the first, `i` ignores, `u` undoes, `e` edits, `c` copies the result, `?` shows the key list, Esc closes what is open or leaves edit. The rows are a `listbox` with a roving tabindex and `aria-selected`; a polite live region reads each move ("3 of 25: suggestion, serves as"). Every shortcut is also a visible button.
- **Status bar.** Counts on the left; copy result, accept all suggestions, copy rewrite prompt, straighten quotes and the key list on the right.
- **Phones and short windows** (below 900 by 500). The page flows. The text pane comes first, then the status bar. A bar fixed to the bottom shows the selected finding on one line (tag, matched words, `[ ‹ ]`, `[ 3/25 › ]`, `[ ⋯ ]` for more, `[ ≡ ]` for the list; the matched words are cut short with an ellipsis so the bar stays one line at 320px); more opens its message and actions, the list opens a full-height sheet with the filters and rows, closed by Esc or its close button, with focus back on list. The bar hides in edit mode, and the page's scroll padding equals its height, so a revealed highlight never sits under it.
- "Copy rewrite prompt" builds a prompt with the flagged sentences and what is wrong with each, for people who want a chatbot to do the rewrite. It copies to the clipboard and sends nothing.
- States: empty (what to paste, and a sample to load), checking (shown for long texts), error (the engine threw: the message and a link to open an issue), nothing found.
- Optional "straighten quotes" setting, off by default, because curly quotes are what word processors produce. It never touches protected spans.

## Visual direction

The owner's constraint is an ASCII theme, and the owner picked the modern terminal look: rounded box frames with the title set into the top line, as in lazygit, btop and the Charm tools. The first version's strict `+-|` frames read as dated and hard to scan.

- Frames are CSS borders with small rounded corners and the title set into the top edge, not box-drawing characters. They look like `╭─ title ─╮` but stay crisp at any width, never misalign, and are not read out by screen readers. Structure comes from HTML landmarks and headings.
- Buttons and tabs read `[ label ]`; a pressed mode, filter or chosen option and the selected finding row are inverse video, and the row is also marked with `>`. Hover is a light wash of ink.
- Type: the system monospace stack (`ui-monospace`, `SFMono-Regular`, `Menlo`, `Consolas`, `monospace`), because monospace is the theme and the system font avoids a download. Text in the text pane is 16px with a line height of 1.7 and no extra letter spacing.
- The header is one line with the name in plain text. The figlet wordmark stays in the README only.
- Light palette: background `#f6f3ec`, text `#1b1a17`, secondary text `#57534a`, one accent `#a8400c` used only for changes and the focused finding.
- Dark palette, following the system setting with a manual toggle: background `#15140f`, text `#ece8dd`, secondary text `#a9a396`, accent `#ff9a52`.
- All text pairs meet WCAG AA, checked with a contrast tool before release.
- Rule pages, the rules index and the 404 page use the same frames and one-line header.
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
