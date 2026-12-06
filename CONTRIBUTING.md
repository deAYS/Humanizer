# Contributing

Bug reports with the exact text that went wrong help most. If a rule matched something it should not have, use the **False positive** issue form and paste the sentence.

## Setup

```sh
npm install
npm run dev         # the tool page with live reload
npm test            # all tests
npm run typecheck
npm run lint        # Biome; `npm run format` fixes formatting
npm run build       # site into dist/, including one page per rule
npm run build:cli   # CLI into lib/
npm run build && npm run preview   # the built site, including rule pages and the 404 page
```

`npm run dev` serves only the tool page. The rule pages, the rules index and the 404 page are written after the Vite build, so use `npm run preview` after a build to see them.

Node 22.18 or newer.

## Layout

| Path                  | What lives there                                                                                         |
| --------------------- | -------------------------------------------------------------------------------------------------------- |
| `src/core`            | text model, `analyze()`, `apply()`, edit helpers. No dependencies, no Node APIs: it runs in the browser. |
| `src/rules`           | one file per group of rules, registered in `index.ts`. CC BY-SA 4.0.                                     |
| `src/cli`             | the `humanizer` command                                                                                  |
| `src/web`             | the browser tool                                                                                         |
| `src/site`, `scripts` | the static rule pages, rules index, 404 page and sitemap generated after the Vite build                  |
| `tests`               | Vitest tests                                                                                             |

## Adding or changing a rule

A rule is an object with an id, a name, a category, a kind, a signal strength, a one-line summary, a longer explanation, worked examples and a `detect` function. Most rules are built with `phraseRule()` from `src/rules/phrase.ts`, which turns a list of regular expressions and replacement options into a detector.

Before you open a pull request:

1. Pick the kind honestly. `fix` is applied without asking, so it is only for edits that cannot change meaning in any human text. If you can think of one sentence a person might write where the edit would be wrong, it is a `suggestion` or a `flag`.
2. Give the pattern a source. Patterns should be documented somewhere other than a hunch, usually the Wikipedia page [Signs of AI writing](https://en.wikipedia.org/wiki/Wikipedia:Signs_of_AI_writing). Mark the rule `weak` if the source calls it historical or weak on its own.
3. Write examples, including one that must not match. `tests/rules.test.ts` runs every example: `flagged` lists the excerpts the rule should report, and `output` is the text after accepting the first option of each finding. Literal uses of a word ("the Old Testament", "Garner, Texas", "He served as mayor.") make good negative examples.
4. Keep the copy plain. The summary and message are one sentence about what a reader notices. Do not guess how the text was made, and do not use em dashes in rule text. To point to another rule in an explanation, write `(see rule-id)`; the rule page turns it into a link with that rule's name. The site's own copy is checked against these rules in `tests/web-copy.test.ts`.
5. Use word boundaries in the regular expressions, and avoid nested quantifiers over the same characters. Every rule runs on 200 KB of text in tests.

## Commits and pull requests

One-line conventional commit subjects (`feat(rules): ...`, `fix(core): ...`). Pull requests need a green CI run: typecheck, lint and build on Node 24, and tests on Node 22 and 24.
