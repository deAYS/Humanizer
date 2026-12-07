import type { Filter, RowState } from "./workspace.ts";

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
  nothingToCheck: "Nothing to check yet",
  nothingToClear: "The box is already empty",
  /** Read out after Accept all: "16 accepted". */
  acceptedAll: (n: number) => `${n} accepted`,
  weak: "weak signal",
  weakNote:
    "weak signal: common in human writing too. It counts for more when other patterns are present.",
  undo: "undo",
  redo: "redo",
  ignore: "ignore",
  ignored: "Ignored",
  undone: "Undone. The original words are back.",
  restored: "Back in the list",
  acceptedPrefix: "Accepted: ",
  acceptPrefix: "Accept: ",
  conflictBefore: "Conflicts with ",
  conflictAfter: ". Undo that one to apply this.",
  /** Accessible name of the conflicting finding's button in "Conflicts with ...". */
  conflictLink: (excerpt: string) => `Show the finding for "${excerpt}"`,
  /** The tag at the start of a row, by what has happened to the finding. */
  tags: {
    applied: "fixed",
    reverted: "undone",
    accepted: "accepted",
    blocked: "conflict",
    pending: "suggestion",
    ignored: "ignored",
  } satisfies Record<RowState, string>,
  /** A flag nobody has ignored. */
  flagTag: "review",
  filters: {
    all: "all",
    fix: "fixes",
    suggestion: "suggestions",
    flag: "review",
  } satisfies Record<Filter, string>,
  /** Accessible name of a filter tab: "Show suggestions, 16". */
  filterName: (label: string, n: number) => `Show ${label}, ${n}`,
  /** Shown in a filter with no rows. */
  emptyFilter: "Nothing of this kind in the text.",
  /** The position in the findings pane title and the phone bar: "3/25". */
  position: (i: number, n: number) => `${i}/${n}`,
  /** Read out when the selection moves: "3 of 25: suggestion, serves as". */
  announce: (i: number, n: number, tag: string, excerpt: string) =>
    `${i} of ${n}: ${tag}, ${excerpt}`,
  /** The phone bar's buttons, for screen readers. */
  previous: "Previous finding",
  atFirst: "This is the first finding",
  atLast: "This is the last finding",
  next: (i: number, n: number) => `Next finding (now ${i} of ${n})`,
  /** "3 fixed, 4 suggestions (2 accepted), 1 to review"; accepted ones stay in the suggestions. */
  summary: (fixed: number, suggestions: number, review: number, accepted = 0) =>
    `${fixed} fixed, ${suggestions} ${suggestions === 1 ? "suggestion" : "suggestions"}${accepted > 0 ? ` (${accepted} accepted)` : ""}, ${review} to review`,
} as const;
