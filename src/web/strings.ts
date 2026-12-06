import type { FindingKind } from "../core/index.ts";

/**
 * Every string the script puts on the page. The static copy lives in index.html; both are run
 * through the rules by tests/web-copy.test.ts.
 */
export const STRINGS = {
  copied: "Copied",
  copyFailed: "Copy failed. Select the text and press Ctrl+C (Cmd+C on a Mac).",
  nothingToRewrite: "Nothing left to rewrite",
  nothingToCopy: "Nothing to copy yet",
  nothingToAccept: "No suggestions left to accept",
  weak: "weak signal",
  undo: "Undo",
  redo: "Redo",
  ignore: "Ignore",
  ignored: "Ignored",
  acceptedPrefix: "Accepted: ",
  acceptPrefix: "Accept: ",
  conflictBefore: "Conflicts with ",
  conflictAfter: ". Undo that one to apply this.",
  groups: {
    fix: "Fixed automatically",
    suggestion: "Suggestions",
    flag: "Worth a second look",
  } satisfies Record<FindingKind, string>,
  /** Accessible name of a footnote marker in the result. */
  marker: (n: number, ruleName: string) => `Finding ${n}: ${ruleName}`,
  /** Accessible name of a row's number, which links back to its marker. */
  backToText: (n: number) => `Show finding ${n} in the result`,
  /** Hidden text that tells a button which row it belongs to. */
  forFinding: (n: number) => ` (finding ${n})`,
  findingSuffix: (n: number) => ` finding ${n}`,
  /** Visible label of a rule's "Accept all" button, "[ Accept all 3 ]". */
  acceptRule: (n: number) => `Accept all ${n}`,
  /** Hidden rest of its name: "Accept all 3 Emoji marker suggestions". */
  acceptRuleName: (ruleName: string) => ` ${ruleName} suggestions`,
  /** Accessible name of the "[4]" link in "Conflicts with [4]". */
  conflictLink: (n: number) => `Finding ${n}`,
  /** "3 fixed, 4 suggestions (2 accepted), 1 to review"; accepted ones stay in the suggestions. */
  summary: (fixed: number, suggestions: number, review: number, accepted = 0) =>
    `${fixed} fixed, ${suggestions} ${suggestions === 1 ? "suggestion" : "suggestions"}${accepted > 0 ? ` (${accepted} accepted)` : ""}, ${review} to review`,
} as const;
