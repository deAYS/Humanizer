import { replaceSpan } from "../core/edits.ts";
import { overlapsProtected } from "../core/text-model.ts";
import type { Draft, Rule, TextModel } from "../core/types.ts";

/**
 * A run of emoji: flags, keycaps such as 1\uFE0F\u20E3, and pictographs with an optional skin tone, joined
 * to more by zero width joiners. A pictograph that shows as text by default, such as \u00A9, \u2122 or \u2194,
 * counts only when a variation selector asks for the emoji form. Tag characters after a
 * pictograph make the flag of a region such as Scotland and belong to it.
 */
const LEADING_EMOJI =
  /^(?:\p{Regional_Indicator}{2}|[0-9#*]\uFE0F?\u20E3|(?:\p{Emoji_Presentation}|\p{Extended_Pictographic}(?=\uFE0F))\uFE0F?\p{Emoji_Modifier}?[\u{E0020}-\u{E007E}]*\u{E007F}?(?:\u200D\p{Extended_Pictographic}\uFE0F?\p{Emoji_Modifier}?)*)+/u;

/**
 * Bold with asterisks or underscores, inside one line. The inner text may not contain the
 * delimiter, so an unclosed one costs a scan to the next delimiter only. Underscores inside a
 * word, as in snake__case, are not bold.
 */
const BOLD =
  /\*\*(?=[^\s*])((?:(?!\*\*)[^\n])*?[^\s*])\*\*|(?<![\p{L}\p{N}_])__(?=[^\s_])((?:(?!__)[^\n])*?[^\s_])__(?![\p{L}\p{N}_])/gu;

/** `__init__` and `__main__.py` are identifiers, not bold. */
function isDunder(m: RegExpMatchArray, text: string, end: number): boolean {
  if (m[2] === undefined) return false;
  return /^[A-Za-z0-9_]+$/.test(m[2]) || /^[.(\p{L}\p{N}_]/u.test(text[end] ?? "");
}

export const boldOveruse: Rule = {
  id: "bold-overuse",
  name: "Heavy bold",
  category: "formatting",
  kind: "suggestion",
  signal: "weak",
  summary: "Bold is used so often here that it no longer marks what matters.",
  why: 'Chatbot replies often bold several phrases in every paragraph, or start each list item with a bold label and a colon, as in "**Speed:** it is fast". When everything is bold, nothing stands out, and the page reads like slides instead of prose. Wikipedia\'s Signs of AI writing page lists both excessive boldface and these inline-header lists. Bold is pointed out in a paragraph or list item with two or more bold phrases, and in a bold label before a colon at the start of a list item; headings are left alone. The option removes the asterisks or underscores and keeps the words.',
  examples: [
    {
      input: "The **bridge** opened in **1932** and is **red**.",
      output: "The bridge opened in 1932 and is red.",
    },
    {
      input: "- **Speed:** It is fast.\n- **Cost**: It is cheap.",
      output: "- Speed: It is fast.\n- Cost: It is cheap.",
    },
    {
      input:
        "## The **Bridge** and **River**\n\nOnly **one** word is bold here, and snake__case__names stay.\n\n- The **main** road",
      flagged: [],
    },
  ],
  detect: (model: TextModel): Draft[] => {
    const { text } = model;
    const drafts: Draft[] = [];
    for (const p of model.paragraphs) {
      if (p.kind === "heading") continue;
      const bold = [...text.slice(p.contentStart, p.end).matchAll(BOLD)]
        .map((m) => {
          const start = p.contentStart + m.index;
          return { span: { start, end: start + m[0].length }, inner: m[1] ?? m[2] ?? "", m };
        })
        .filter((b) => !isDunder(b.m, text, b.span.end))
        .filter((b) => !overlapsProtected(model, b.span));
      const first = bold[0];
      // A label may follow a leading emoji, as in "- 🚀 **Speed:** It is fast."
      let labelStart = p.contentStart;
      const emoji = LEADING_EMOJI.exec(text.slice(p.contentStart, p.end));
      if (emoji) {
        labelStart += emoji[0].length;
        while (text[labelStart] === " ") labelStart++;
      }
      const label =
        p.kind === "list-item" &&
        first !== undefined &&
        first.span.start === labelStart &&
        (first.inner.endsWith(":") || text[first.span.end] === ":");
      const reported = bold.length >= 2 ? bold : label && first ? [first] : [];
      const where = p.kind === "list-item" ? "list item" : "paragraph";
      for (const b of reported) {
        const message =
          label && b === first
            ? "This list item starts with a bold label and a colon, which makes the list read like slides."
            : `This ${where} has ${bold.length} bold phrases, so none of them stands out.`;
        drafts.push({
          span: b.span,
          message,
          options: [{ label: "remove bold", edit: replaceSpan(b.span, b.inner) }],
        });
      }
    }
    return drafts;
  },
};

/** A closing sequence of hashes after a heading, as in "## Title ##". */
const CLOSING_HASHES = /(?:^|[ \t]+)#+[ \t]*$/;

export const titleCaseHeading: Rule = {
  id: "title-case-heading",
  name: "Title case heading",
  category: "formatting",
  kind: "flag",
  signal: "weak",
  summary: "This heading capitalises every longer word instead of using sentence case.",
  why: 'Chatbots tend to write headings in title case, as in "Early Life And Career", where Wikipedia and much other writing use sentence case, as in "Early life and career". Wikipedia\'s Signs of AI writing page lists title case in section headings. Title case is also a normal house style in many places, so this is a weak signal and is only pointed out. A heading counts when it has four or more words and every word of four or more letters starts with a capital; words in all capitals, such as NASA, are skipped as acronyms.',
  examples: [
    {
      input: "## The History Of The Bridge\n\nIt opened in 1932.",
      flagged: ["The History Of The Bridge"],
    },
    {
      input: "# Using NASA Data For Climate Research #",
      flagged: ["Using NASA Data For Climate Research"],
    },
    {
      input:
        "## The history of the bridge\n\n## API Reference Guide\n\n## How to build a bridge in Iowa\n\nThe Big Old Bridge Is Still Here.",
      flagged: [],
    },
  ],
  detect: (model: TextModel): Draft[] => {
    const { text } = model;
    const drafts: Draft[] = [];
    for (const p of model.paragraphs) {
      if (p.kind !== "heading") continue;
      let content = text.slice(p.contentStart, p.end);
      const closing = CLOSING_HASHES.exec(content);
      if (closing) content = content.slice(0, closing.index);
      const lead = content.length - content.trimStart().length;
      content = content.trim();
      const words = content.split(/\s+/).filter((w) => /[\p{L}\p{N}]/u.test(w));
      if (words.length < 4) continue;
      let checked = 0;
      let titleCase = true;
      for (const w of words) {
        const letters = w.replace(/\P{L}/gu, "");
        // Short words may stay in lower case in title case; all capitals are acronyms.
        if (letters.length < 4 || letters === letters.toUpperCase()) continue;
        checked++;
        if (!/^\p{Lu}/u.test(letters)) {
          titleCase = false;
          break;
        }
      }
      if (!titleCase || checked === 0) continue;
      const start = p.contentStart + lead;
      drafts.push({
        span: { start, end: start + content.length },
        message: "Every word of four or more letters in this heading starts with a capital.",
      });
    }
    return drafts;
  },
};

export const emojiMarker: Rule = {
  id: "emoji-marker",
  name: "Emoji marker",
  category: "formatting",
  kind: "suggestion",
  signal: "weak",
  summary: "An emoji at the start of a heading or list item works as decoration, not content.",
  why: "Chatbot replies often put an emoji in front of each heading or list item, a rocket for the launch plan and a check mark for each benefit. The emoji repeats what the words already say and makes a document look like a social media post. Wikipedia's Signs of AI writing page lists emoji used this way. Only an emoji at the very start of a heading or list item is pointed out; emoji inside a sentence are left alone. The option removes the emoji and the space after it.",
  examples: [
    {
      input: "## 🚀 Getting started\n\n- ✅ Fast\n- 👍🏽 Cheap\n- 🇫🇷 French",
      output: "## Getting started\n\n- Fast\n- Cheap\n- French",
    },
    {
      input:
        "The launch went well 🚀 and we celebrated.\n\n- Ship it 🚀\n- © 2026 Acme\n\n> 🚀 Quoted",
      flagged: [],
    },
  ],
  detect: (model: TextModel): Draft[] => {
    const { text } = model;
    const drafts: Draft[] = [];
    for (const p of model.paragraphs) {
      if (p.kind !== "heading" && p.kind !== "list-item") continue;
      const m = LEADING_EMOJI.exec(text.slice(p.contentStart, p.end));
      if (!m) continue;
      const end = p.contentStart + m[0].length;
      // A bare emoji is the whole item; removing it would leave an empty marker.
      if (!/\S/.test(text.slice(end, p.end))) continue;
      const span = { start: p.contentStart, end };
      const edit = { ...span, end: text[end] === " " ? end + 1 : end, replacement: "" };
      drafts.push({
        span,
        message: "This emoji at the start of the line works as decoration, not content.",
        options: [{ label: "remove", edit }],
      });
    }
    return drafts;
  },
};
