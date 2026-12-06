import { removeSentence, removeSpan, replaceSpan } from "../core/edits.ts";
import { overlapsProtected } from "../core/text-model.ts";
import type { Draft, Rule, Sentence, Span, TextModel } from "../core/types.ts";
import { phraseRule } from "./phrase.ts";

/** The model's sentences grouped by paragraph index. */
function byParagraph(model: TextModel): Sentence[][] {
  const groups: Sentence[][] = model.paragraphs.map(() => []);
  for (const s of model.sentences) groups[s.paragraph]?.push(s);
  return groups;
}

function removal(model: TextModel, s: Sentence, message: string): Draft {
  return {
    span: { start: s.start, end: s.end },
    message,
    options: [{ label: "remove", edit: removeSentence(model, s) }],
  };
}

/** Openers a person does not write to begin a piece of their own; removed by default. */
const OPENER =
  /^(?:great question|good question|excellent question|what a great question|you['’]re absolutely right)[!.]*$/i;
/** Short answers a person also writes, as in a reply to "Can you come?"; only suggested. */
const SHORT_ANSWER = /^(?:certainly|sure|of course|absolutely)[!.]*$/i;
const OPENER_WORDS =
  "(?:certainly|of course|absolutely|sure|great question|good question|what a great question|excellent question|you['’]re absolutely right)";
const OPENER_HERE = new RegExp(
  `^${OPENER_WORDS}[!.,]* here(?: is|['’]s| are) [^\\n]{0,200}:$`,
  "i",
);
const HERE = /^here(?: is|['’]s| are) (?:a|an|the|your|some|my)\b[^\n]{0,200}:$/i;
const HERE_LINE =
  /^here(?: is|['’]s| are) (?:a|an|the|your|some|my)\b[^\n]{0,200}:(?=[ \t]*\r?\n)/i;

const OPENER_MESSAGE = "Readers notice this line; it belongs to a chat, not to the finished text.";
const PREAMBLE_MESSAGE =
  "This opening line reads as a reply in a chat; remove it unless it belongs in the text.";

interface Leading {
  openers: Draft[];
  preambles: Draft[];
}

/**
 * The chat-style lines at the very start of the text. The walk goes on through consecutive
 * lines of either kind, across paragraphs they fill, and stops at the first sentence of real
 * text, so a later line, such as "Sure." answering a question, is never taken.
 */
function leadingLines(model: TextModel): Leading {
  const { text } = model;
  const groups = byParagraph(model);
  const found: Leading = { openers: [], preambles: [] };
  for (let pi = 0; pi < model.paragraphs.length; pi++) {
    if (model.paragraphs[pi]?.kind !== "text") return found;
    for (const s of groups[pi] ?? []) {
      const body = text.slice(s.start, s.end);
      if (OPENER.test(body)) {
        found.openers.push(removal(model, s, OPENER_MESSAGE));
        continue;
      }
      if (SHORT_ANSWER.test(body) || OPENER_HERE.test(body) || HERE.test(body)) {
        found.preambles.push(removal(model, s, PREAMBLE_MESSAGE));
        continue;
      }
      const line = HERE_LINE.exec(body);
      if (line) {
        // The sentence runs on past the line, so only the line goes.
        const span = { start: s.start, end: s.start + line[0].length };
        found.preambles.push({
          span,
          message: PREAMBLE_MESSAGE,
          options: [{ label: "remove", edit: replaceSpan(span, "") }],
        });
      }
      return found;
    }
  }
  return found;
}

/**
 * An offer to work on the reply itself: a verb plus an object that points back at the text.
 * "Explain the rules to Sam" has no such object, so it is a plain question and is kept. After
 * "it", "this" or "that" only a few words that still point at the reply may follow, so
 * "explain it to Sam" is kept too.
 */
const PRONOUN_TAIL = "(?: (?:further|in more detail|for you|a bit more|more clearly))?";
const OFFER_NOUN =
  "(?:the (?:text|draft|essay|email|post|article|answer|list|summary)|a (?:shorter|longer) version|more examples|more details?|any changes|anything else)\\b[^.!?\\n]{0,150}";
const OFFER_VERB =
  "(?:expand|elaborate|adjust|revise|rewrite|rephrase|modify|tweak|refine|tailor|shorten|condense|simplify|summari[sz]e|reformat|clarify|explain)(?: (?:on|upon))?";
const OFFER =
  `(?:${OFFER_VERB} (?:(?:it|this|that)${PRONOUN_TAIL}|${OFFER_NOUN})` +
  `|make (?:it|this|that) (?:shorter|longer|simpler|clearer|more \\w+|less \\w+)${PRONOUN_TAIL}` +
  "|make (?:any )?(?:further |more |other )?(?:changes|adjustments|edits|revisions)\\b[^.!?\\n]{0,150})";

/** Offers to rework the reply, and "Happy writing!"; removal is only suggested. */
const CLOSERS = [
  new RegExp(`^would you like me to ${OFFER}\\?$`, "i"),
  new RegExp(`^let me know if you(?:['\u2019]d| would) like me to ${OFFER}[.!]*$`, "i"),
  /^let me know if you(?:['\u2019]d| would) like (?:any (?:other |further |more )?(?:changes|adjustments|edits|revisions|tweaks)\b|(?:a|an) (?:\w+ )?(?:version|draft)\b|more (?:details?|information|examples)\b)[^.!?\n]{0,120}[.!]*$/i,
  /^happy (?:writing|coding)!+$/i,
];
/** Courtesy sign-offs that people also write to each other; removal is only suggested. */
const SIGN_OFFS = [
  /^(?:I )?hope (?:this|that) helps(?: you)?[.!]*$/i,
  /^let me know if you have any (?:other|more|further) questions[.!]*$/i,
  /^feel free to (?:ask|reach out|let me know)(?: me| to me)?(?: if\b[^.!?\n]{0,120}| with (?:any )?(?:other |more |further )?questions\b[^.!?\n]{0,60}| for (?:more|further|clarification|help|assistance)\b[^.!?\n]{0,60})?[.!]*$/i,
  /^is there anything else(?: I can (?:help(?: you)? with|do for you)| you(?:['\u2019]d| would) like to know)?\?$/i,
];

const CLOSER_MESSAGE =
  "Readers notice this sign-off; it belongs to a chat, not to the finished text.";
const SIGN_OFF_MESSAGE =
  "This closing line talks to whoever asked, not to the reader; remove it unless it belongs in the text.";

interface Trailing {
  closers: Draft[];
  signOffs: Draft[];
}

/**
 * The chat-style lines at the very end of the text. The walk goes back through consecutive
 * sentences of either kind, across the paragraphs they fill, and stops at the first sentence of
 * real text, so a line such as "Let me know if you have any other questions." followed by more
 * text is never taken.
 */
function trailingLines(model: TextModel): Trailing {
  const { text } = model;
  const found: Trailing = { closers: [], signOffs: [] };
  // Everything after the walk's position is whitespace or a sentence already taken.
  let after = text.length;
  for (let i = model.sentences.length - 1; i >= 0; i--) {
    const s = model.sentences[i] as Sentence;
    if (model.paragraphs[s.paragraph]?.kind !== "text") break;
    if (text.slice(s.end, after).trim() !== "") break;
    const body = text.slice(s.start, s.end);
    if (CLOSERS.some((re) => re.test(body))) {
      found.closers.unshift(removal(model, s, CLOSER_MESSAGE));
    } else if (SIGN_OFFS.some((re) => re.test(body))) {
      found.signOffs.unshift(removal(model, s, SIGN_OFF_MESSAGE));
    } else {
      break;
    }
    after = s.start;
  }
  return found;
}

export const chatOpener: Rule = {
  id: "chat-opener",
  name: "Chatbot opener",
  category: "chat-leftovers",
  kind: "fix",
  signal: "strong",
  summary: 'The text opens with a line that answers a chat request, such as "Great question!".',
  why: 'Chatbots often begin by answering the person who asked, with "Great question!" or "You\'re absolutely right." Those lines belong to the conversation, not to the piece of writing, and a reader who meets one at the top of a finished text is left wondering who is being answered. Wikipedia\'s Signs of AI writing page lists them as collaborative communication left in by mistake. Only these whole sentences at the very start of the text are removed, so "Of course the bridge fell." and a "Great question!" said later on stay as they are. Short answers such as "Certainly." or "Sure." and lines such as "Here is the summary:" are only suggested (see chat-preamble), since people write them too.',
  examples: [
    {
      input: "Great question! You're absolutely right. The bridge opened in 1932.",
      output: "The bridge opened in 1932.",
    },
    {
      input: "You're absolutely right.\n\nThe bridge opened in 1932.",
      output: "The bridge opened in 1932.",
    },
    {
      input: "Of course the bridge fell. Sure enough, it rained.",
      output: "Of course the bridge fell. Sure enough, it rained.",
    },
    {
      input: "Can you check the bridge?\n\nGreat question! It opened in 1932.",
      flagged: [],
    },
  ],
  detect: (model: TextModel): Draft[] => leadingLines(model).openers,
};

export const chatPreamble: Rule = {
  id: "chat-preamble",
  name: "Chat preamble",
  category: "chat-leftovers",
  kind: "suggestion",
  signal: "strong",
  summary:
    'The text opens with a short reply or a line such as "Here is the summary:" that introduces it.',
  why: 'A chatbot answering a request often starts with "Certainly!", "Sure!", "Of course." or a line such as "Here is the revised text:" before the text itself. Left at the top of a finished piece, the line talks to whoever asked, not to the reader. Wikipedia\'s Signs of AI writing page lists these lines as collaborative communication left in by mistake. People write the same words, as in an email that answers "Can you come on Friday?" with "Sure.", so removal is only offered, and only for whole lines at the very start of the text.',
  examples: [
    {
      input: "Sure! Here is a short summary:\n\nThe bridge opened in 1932.",
      output: "The bridge opened in 1932.",
    },
    {
      input: "Certainly! Here's your revised paragraph:\nThe bridge opened in 1932.",
      output: "The bridge opened in 1932.",
    },
    {
      input: "Can you come on Friday?\n\nSure.",
      flagged: [],
    },
    {
      input: "The bridge opened in 1932.\n\nHere is the plan:\n\n- Paint it.",
      flagged: [],
    },
  ],
  detect: (model: TextModel): Draft[] => leadingLines(model).preambles,
};

export const chatCloser: Rule = {
  id: "chat-closer",
  name: "Chatbot closer",
  category: "chat-leftovers",
  kind: "suggestion",
  signal: "strong",
  summary:
    'The text ends with an offer to rework it, such as "Would you like me to expand on this?".',
  why: 'A chatbot often ends its answer by offering to change what it just wrote: "Would you like me to make it shorter?", "Let me know if you\'d like any changes." In a finished piece of writing the offer is addressed to nobody, and the text it offers to change is the text itself. Wikipedia\'s Signs of AI writing page lists these lines as collaborative communication left in by mistake. Removal is only offered, never applied by default, for whole sentences in the run of such lines at the very end of the text, and only for offers whose object points back at the text, so "Would you like me to explain the rules to Sam?" and "Let me know if Tuesday works." stay. Courtesy lines such as "I hope this helps!" are only suggested (see chat-sign-off), since people write them too.',
  examples: [
    {
      input: "The bridge opened in 1932. Would you like me to make it shorter? Happy writing!",
      output: "The bridge opened in 1932.",
    },
    {
      input: "The party is at 8. Let me know if you'd like more information about parking.",
      output: "The party is at 8.",
    },
    {
      input: "The bridge opened in 1932.\n\nWould you like me to explain it in more detail?",
      output: "The bridge opened in 1932.",
    },
    {
      input: "The meeting is at noon. Let me know if Tuesday works.",
      flagged: [],
    },
    {
      input: "I can do it. Would you like me to explain the rules to Sam?",
      flagged: [],
    },
    {
      input: "Would you like me to explain it to Sam?",
      flagged: [],
    },
    {
      input: "Let me know if you'd like me to expand on this.\n\nSee you Friday.",
      flagged: [],
    },
  ],
  detect: (model: TextModel): Draft[] => trailingLines(model).closers,
};

export const chatSignOff: Rule = {
  id: "chat-sign-off",
  name: "Chat sign-off",
  category: "chat-leftovers",
  kind: "suggestion",
  signal: "strong",
  summary: 'The text ends with a courtesy line such as "I hope this helps!".',
  why: 'A chatbot usually ends its answer by talking to the person who asked: "I hope this helps!", "Let me know if you have any other questions.", "Feel free to reach out." In a finished piece of writing these lines are addressed to nobody. Wikipedia\'s Signs of AI writing page lists them as collaborative communication left in by mistake. People end their own emails the same way, so removal is only offered, and only for whole sentences in the run of such lines at the very end of the text. The same line followed by more text, and ordinary requests such as "Let me know if Tuesday works.", are left alone.',
  examples: [
    {
      input:
        "The bridge opened in 1932. I hope this helps! Let me know if you have any other questions.",
      output: "The bridge opened in 1932.",
    },
    {
      input: "Bring bread. Is there anything else?",
      output: "Bring bread.",
    },
    {
      input: "Let me know if you have any other questions.\n\nThe rent is due Monday.",
      flagged: [],
    },
    {
      input: "Is there anything else?\n\nYes, the keys are under the mat.",
      flagged: [],
    },
    {
      input: "Would you like me to pick you up? Feel free to reach out to Tom.",
      flagged: [],
    },
  ],
  detect: (model: TextModel): Draft[] => trailingLines(model).signOffs,
};

export const aiSelfReference = phraseRule(
  {
    id: "ai-self-reference",
    name: "AI self-reference",
    category: "chat-leftovers",
    kind: "fix",
    signal: "strong",
    summary:
      'The sentence starts with a chatbot describing itself, as in "As an AI language model,".',
    why: 'Phrases such as "As an AI language model," are a chatbot talking about itself. A reader who meets one in a finished text is left wondering who is speaking, and Wikipedia\'s Signs of AI writing page lists them among the clearest leftovers. The phrase is removed and the rest of the sentence is kept, starting with a capital letter.',
    examples: [
      {
        input: "As an AI language model, I cannot browse the web.",
        output: "I cannot browse the web.",
      },
      {
        input: "As an AI researcher, she studies vision models.",
        output: "As an AI researcher, she studies vision models.",
      },
    ],
  },
  [
    {
      re: /\bAs (?:an AI(?: language model)?|a large language model),/,
      remove: true,
      capitalizeNext: true,
      sentenceStart: true,
    },
  ],
);

export const refusal = phraseRule(
  {
    id: "refusal",
    name: "Chatbot refusal",
    category: "chat-leftovers",
    kind: "flag",
    signal: "strong",
    summary: "This sentence turns down a request in the words chat assistants use.",
    why: "Lines such as \"I'm sorry, but I can't help with that\" are how chat assistants decline a request. In a finished text the line speaks to nobody, and the passage around it may be missing whatever was turned down. Wikipedia's Signs of AI writing page lists refusals among the leftovers of chat output. The tool cannot know what should go in its place, so it only points it out.",
    examples: [
      {
        input: "I'm sorry, but I can't provide medical advice.",
        flagged: ["I'm sorry, but I can't"],
      },
      {
        input: "I cannot assist with that request.",
        flagged: ["I cannot assist"],
      },
      {
        input: "I'm sorry, but the shop is closed. I cannot wait any longer.",
        flagged: [],
      },
    ],
  },
  [
    { re: /\bI(?:['’]m| am) sorry, but I (?:can['’]t|cannot|can not)\b/ },
    { re: /\bI cannot (?:provide|help with|assist)\b/ },
  ],
);

// ChatGPT wraps its citation tokens in private-use characters U+E200 to U+E202.
const CITATION =
  /:contentReference\[oaicite:\d+\]\{index=\d+\}|\[oaicite:\d+\]|(?<![A-Za-z0-9])\uE200?(?:cite\uE202?)?(?:turn\d+(?:search|news|view)\d+\uE202?)+\uE201?(?![A-Za-z0-9])|【\d+(?::\d+)?†[^】\n]{0,80}】/g;
const URL_START = /^(?:https?:\/\/|www\.)/i;
const TRACKING = /([?&])utm_source=(?:chatgpt\.com|openai)(?=[&#]|$)/gi;

const CITATION_MESSAGE =
  "This citation marker only works inside a chat window and means nothing to a reader.";
const TRACKING_MESSAGE = "This tracking tag does nothing for the reader.";

/** Tracking parameters in the URL at `p`, with neighbouring ones merged into one span. */
function trackingSpans(text: string, p: Span): Span[] {
  const runs: Span[] = [];
  for (const m of text.slice(p.start, p.end).matchAll(TRACKING)) {
    const start = p.start + m.index;
    const end = start + m[0].length;
    const last = runs[runs.length - 1];
    if (last && last.end === start) last.end = end;
    else runs.push({ start, end });
  }
  // "?utm_source=x&a=1" keeps "?a=1"; "?utm_source=x" and "&utm_source=x" go whole.
  return runs.map((r) =>
    text[r.start] === "?" && text[r.end] === "&" ? { start: r.start + 1, end: r.end + 1 } : r,
  );
}

function detectCitations(model: TextModel): Draft[] {
  const { text } = model;
  const drafts: Draft[] = [];
  for (const m of text.matchAll(CITATION)) {
    const span = { start: m.index, end: m.index + m[0].length };
    // This rule may read protected text only to edit URLs; code stays untouched.
    if (overlapsProtected(model, span)) continue;
    drafts.push({
      span,
      message: CITATION_MESSAGE,
      options: [{ label: "remove", edit: removeSpan(text, span) }],
    });
  }
  // A protected span that begins with a URL is a URL, not code or front matter.
  for (const p of model.protected) {
    if (!URL_START.test(text.slice(p.start, p.start + 8))) continue;
    for (const span of trackingSpans(text, p)) {
      drafts.push({
        span,
        message: TRACKING_MESSAGE,
        options: [{ label: "remove", edit: replaceSpan(span, "") }],
      });
    }
  }
  return drafts.sort((a, b) => a.span.start - b.span.start);
}

export const citationArtifact: Rule = {
  id: "citation-artifact",
  name: "Citation artifact",
  category: "chat-leftovers",
  kind: "fix",
  signal: "strong",
  summary: "This is a citation marker or tracking tag of the kind chat tools add.",
  why: 'Text copied out of a chat tool often brings along the markers it uses to point at its sources: ":contentReference[oaicite:0]{index=0}", "turn0search0", "【4†source】", or "utm_source=chatgpt.com" added to links. They mean nothing outside the chat window, and a reader sees only clutter. Wikipedia\'s Signs of AI writing page lists these markers. They are removed; the link itself is kept, minus the tracking tag.',
  readsProtected: true,
  examples: [
    {
      input:
        "The bridge opened in 1932.:contentReference[oaicite:0]{index=0} It is red [oaicite:1].",
      output: "The bridge opened in 1932. It is red.",
    },
    {
      input: "It opened in 1932 \uE200cite\uE202turn0search0\uE202turn0news2\uE201 and is red.",
      output: "It opened in 1932 and is red.",
    },
    {
      input:
        "See https://example.com/page?utm_source=chatgpt.com and https://example.com/?a=1&utm_source=openai&b=2.",
      output: "See https://example.com/page and https://example.com/?a=1&b=2.",
    },
    {
      input: "See https://example.com/?utm_source=chatgpt.com&a=1 for details.",
      output: "See https://example.com/?a=1 for details.",
    },
    {
      input: "Run `curl https://x.com/?utm_source=chatgpt.com` and read [oaicite] notes.",
      flagged: [],
    },
  ],
  detect: detectCitations,
};

export const knowledgeCutoff = phraseRule(
  {
    id: "knowledge-cutoff",
    name: "Knowledge cutoff",
    category: "chat-leftovers",
    kind: "suggestion",
    signal: "weak",
    summary:
      "This phrase refers to a chatbot's training data, so the fact after it may be out of date.",
    why: 'A chatbot only knows what was in its training data, so it hedges with "As of my last knowledge update," before a claim. In a finished text the phrase makes no sense, and the claim that follows may no longer be true. Wikipedia\'s Signs of AI writing page lists this disclaimer. Removing the phrase is offered, but check the fact first.',
    examples: [
      {
        input: "As of my last knowledge update in January 2024, the bridge was closed.",
        output: "The bridge was closed.",
      },
      {
        input: "As of my last visit, the bridge was closed.",
        flagged: [],
      },
    ],
  },
  [
    {
      re: /\bAs of my (?:last )?(?:knowledge|training) (?:update|cutoff|cut-off)(?: in \w+ \d{4}| in \d{4})?,/,
      message:
        "This phrase refers to a chatbot's training data, so check that the fact after it is still current.",
      remove: true,
      capitalizeNext: true,
      sentenceStart: true,
    },
  ],
);
