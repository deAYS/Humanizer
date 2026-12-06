/** Half-open range of UTF-16 offsets into the original input: [start, end). */
export interface Span {
  start: number;
  end: number;
}

/** Replace `input.slice(start, end)` with `replacement`. */
export interface Edit extends Span {
  replacement: string;
  /** Uppercase the first letter that follows this edit in the output. */
  capitalizeNext?: boolean;
}

export type FindingKind = "fix" | "suggestion" | "flag";

/** strong: a current, reliable pattern. weak: historical, or weak on its own. */
export type Signal = "strong" | "weak";

export type Category =
  | "chat-leftovers"
  | "filler"
  | "vocabulary"
  | "significance"
  | "attribution"
  | "structure"
  | "formatting"
  | "punctuation"
  | "placeholders";

export interface Option {
  /** Short label for a button, e.g. "is" or "comma". */
  label: string;
  edit: Edit;
}

export interface Finding {
  /** Stable for one analysis of one input: `${ruleId}@${span.start}`. */
  id: string;
  ruleId: string;
  kind: FindingKind;
  signal: Signal;
  category: Category;
  span: Span;
  /** input.slice(span.start, span.end) */
  excerpt: string;
  /** One sentence saying what is wrong here. */
  message: string;
  /** fix: exactly one. suggestion: one or more. flag: none. */
  options: Option[];
}

export interface Sentence extends Span {
  paragraph: number;
}

export type BlockKind = "text" | "heading" | "list-item" | "quote";

export interface Paragraph extends Span {
  kind: BlockKind;
  /** Offset where the block's own text starts, after "## ", "- ", "> " and the like. */
  contentStart: number;
}

export interface TextModel {
  text: string;
  /** Code, URLs, email addresses and front matter. Sorted, non-overlapping. */
  protected: Span[];
  paragraphs: Paragraph[];
  sentences: Sentence[];
  /**
   * Matched pairs of double quotes, straight or curly, inside one paragraph, quote marks
   * included. An unmatched mark is ignored. Quoted spans are not protected; rules use them
   * to downgrade a fix to a suggestion.
   */
  quoted: Span[];
}

/** What a rule reports before the engine turns it into a Finding. */
export interface Draft {
  span: Span;
  message: string;
  options?: Option[];
}

export interface Example {
  input: string;
  /** Expected text after choosing the first option of every finding this rule reports. */
  output?: string;
  /** Expected excerpts of the findings this rule reports, in order. */
  flagged?: string[];
}

export interface Rule {
  id: string;
  name: string;
  category: Category;
  kind: FindingKind;
  signal: Signal;
  /** One line, shown in the findings list and on the rules index. */
  summary: string;
  /** A paragraph or two for the rule's own page. */
  why: string;
  examples: Example[];
  /** Set only for the one rule allowed to edit inside URLs. */
  readsProtected?: boolean;
  detect(model: TextModel): Draft[];
}

export interface Analysis {
  text: string;
  findings: Finding[];
}

export interface Choice {
  findingId: string;
  optionIndex: number;
}

export type Segment =
  | { type: "same"; text: string }
  | { type: "del"; text: string; findingId: string }
  | { type: "ins"; text: string; findingId: string };

export interface ApplyResult {
  text: string;
  segments: Segment[];
  applied: string[];
  blocked: { findingId: string; by: string }[];
  /** Findings whose span lies inside text an applied edit removed. */
  covered: string[];
}
