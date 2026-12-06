import { removeSentence, removeSpan, replaceSpan } from "../core/edits.ts";
import { overlapsProtected } from "../core/text-model.ts";
import type { Draft, Rule, Sentence, TextModel } from "../core/types.ts";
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

const OPENER =
  /^(?:certainly|of course|absolutely|sure|great question|good question|what a great question|excellent question|you['’]re absolutely right)(?:[!.]*|[!.,]* here(?: is|['’]s| are) [^\n]{0,200}:)$/i;
const HERE = /^here(?: is|['’]s| are) (?:a|an|the|your|some|my)\b[^\n]{0,200}:$/i;
const HERE_LINE =
  /^here(?: is|['’]s| are) (?:a|an|the|your|some|my)\b[^\n]{0,200}:(?=[ \t]*\r?\n)/i;

const OPENER_MESSAGE =
  "This opening line is a chatbot replying to a request, not part of the text.";
const HERE_MESSAGE = "This line introduces a chatbot's answer and is not part of the text.";

function detectOpeners(model: TextModel): Draft[] {
  const { text } = model;
  const groups = byParagraph(model);
  const drafts: Draft[] = [];
  // Stays true while everything before the current paragraph is being removed.
  let atTextStart = true;
  model.paragraphs.forEach((paragraph, pi) => {
    const sentences = groups[pi] ?? [];
    if (paragraph.kind !== "text") {
      atTextStart = false;
      return;
    }
    let i = 0;
    for (; i < sentences.length; i++) {
      const s = sentences[i] as Sentence;
      const body = text.slice(s.start, s.end);
      if (OPENER.test(body)) {
        drafts.push(removal(model, s, OPENER_MESSAGE));
        continue;
      }
      if (atTextStart && HERE.test(body)) {
        drafts.push(removal(model, s, HERE_MESSAGE));
        continue;
      }
      const line = atTextStart ? HERE_LINE.exec(body) : null;
      if (line) {
        // The sentence runs on past the line, so only the line goes.
        const span = { start: s.start, end: s.start + line[0].length };
        drafts.push({
          span,
          message: HERE_MESSAGE,
          options: [{ label: "remove", edit: replaceSpan(span, "") }],
        });
      }
      break;
    }
    atTextStart = atTextStart && i === sentences.length;
  });
  return drafts;
}

/** Things a chatbot offers to do next; plain requests such as "pick you up" are left out. */
const OFFERS =
  "(?:expand|elaborate|adjust|revise|rewrite|rephrase|modify|tweak|refine|tailor|shorten|condense|simplify|summari[sz]e|translate|(?:re)?format|draft|generate|provide|clarify|explain|go (?:deeper|further|into)|dive|break (?:it|this|that) down|make (?:any )?(?:further |more |other )?(?:changes|adjustments|edits|revisions))\\b";

const CLOSERS = [
  /^(?:I )?hope (?:this|that) helps(?: you)?[.!]*$/i,
  /^let me know if you have any (?:other|more|further) questions\b[^.!?\n]{0,80}[.!]*$/i,
  new RegExp(
    `^let me know if you(?:['’]d| would) like (?:me to ${OFFERS}|any (?:other |further |more )?(?:changes|adjustments|edits|revisions|tweaks)\\b|(?:a|an) (?:\\w+ )?(?:version|draft)\\b|more (?:details?|information|examples)\\b)[^.!?\\n]{0,120}[.!]*$`,
    "i",
  ),
  /^feel free to (?:ask|reach out|let me know)(?: me| to me)?(?: if\b[^.!?\n]{0,120}| with (?:any )?(?:other |more |further )?questions\b[^.!?\n]{0,60}| for (?:more|further|clarification|help|assistance)\b[^.!?\n]{0,60})?[.!]*$/i,
  /^is there anything else(?: I can (?:help(?: you)? with|do for you)| you(?:['’]d| would) like to know)?\?$/i,
  /^happy (?:writing|coding)!+$/i,
];
const WOULD_YOU = new RegExp(`^would you like me to ${OFFERS}[^.!?\\n]{0,150}\\?$`, "i");

const CLOSER_MESSAGE = "This closing line is a chatbot signing off, not part of the text.";

function detectClosers(model: TextModel): Draft[] {
  const { text } = model;
  const groups = byParagraph(model);
  const drafts: Draft[] = [];
  // Stays true while everything after the current paragraph is being removed.
  let atTextEnd = true;
  for (let pi = model.paragraphs.length - 1; pi >= 0; pi--) {
    const sentences = groups[pi] ?? [];
    if (model.paragraphs[pi]?.kind !== "text") {
      atTextEnd = false;
      continue;
    }
    let i = sentences.length - 1;
    for (; i >= 0; i--) {
      const s = sentences[i] as Sentence;
      const body = text.slice(s.start, s.end);
      if (!CLOSERS.some((re) => re.test(body)) && !(atTextEnd && WOULD_YOU.test(body))) break;
      drafts.push(removal(model, s, CLOSER_MESSAGE));
    }
    if (i >= 0) atTextEnd = false;
  }
  return drafts.sort((a, b) => a.span.start - b.span.start);
}

export const chatOpener: Rule = {
  id: "chat-opener",
  name: "Chatbot opener",
  category: "chat-leftovers",
  kind: "fix",
  signal: "strong",
  summary: 'The text opens with a chatbot\'s reply to a request, such as "Certainly!".',
  why: 'Chatbots often begin by answering the person who asked: "Certainly!", "Great question!", "Here is the revised text:". Those lines belong to the conversation, not to the piece of writing, and they are a clear sign that text was pasted straight out of a chat window. Wikipedia\'s Signs of AI writing page lists them as collaborative communication left in by mistake. Only whole sentences at the start of the text or of a paragraph are removed, so "Of course the bridge fell." stays as it is.',
  examples: [
    {
      input: "Certainly! Here is a short summary:\n\nThe bridge opened in 1932.",
      output: "The bridge opened in 1932.",
    },
    {
      input: "Great question! Certainly! The bridge opened in 1932.",
      output: "The bridge opened in 1932.",
    },
    {
      input: "Here's your revised paragraph:\nThe bridge opened in 1932.",
      output: "The bridge opened in 1932.",
    },
    {
      input: "Of course the bridge fell. Sure enough, it rained.",
      output: "Of course the bridge fell. Sure enough, it rained.",
    },
    {
      input: "The bridge opened in 1932.\n\nHere is the plan:\n\n- Paint it.",
      flagged: [],
    },
  ],
  detect: detectOpeners,
};

export const chatCloser: Rule = {
  id: "chat-closer",
  name: "Chatbot closer",
  category: "chat-leftovers",
  kind: "fix",
  signal: "strong",
  summary: 'The text ends with a chatbot signing off, such as "I hope this helps!".',
  why: 'A chatbot usually ends its answer by talking to the person who asked: "I hope this helps!", "Let me know if you have any other questions.", "Would you like me to expand on any section?". In a finished piece of writing these lines are addressed to nobody. Wikipedia\'s Signs of AI writing page lists them as collaborative communication left in by mistake. Only whole sentences at the end of the text or of a paragraph are removed, and ordinary requests such as "Let me know if Tuesday works." are left alone.',
  examples: [
    {
      input:
        "The bridge opened in 1932. I hope this helps! Let me know if you have any other questions.",
      output: "The bridge opened in 1932.",
    },
    {
      input: "The bridge opened in 1932.\n\nWould you like me to expand on its history?",
      output: "The bridge opened in 1932.",
    },
    {
      input: "Feel free to reach out if anything is unclear. Happy writing!",
      output: "",
    },
    {
      input: "The meeting is at noon. Let me know if Tuesday works.",
      flagged: [],
    },
    {
      input: "Would you like me to pick you up? Feel free to reach out to Tom.",
      flagged: [],
    },
  ],
  detect: detectClosers,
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
    why: 'Phrases such as "As an AI language model," are a chatbot talking about itself. They never belong in writing that a person presents as their own, and Wikipedia\'s Signs of AI writing page lists them among the clearest leftovers. The phrase is removed and the rest of the sentence is kept, starting with a capital letter.',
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
    summary: "This sentence is a chatbot refusing a request, which a reader should never see.",
    why: "Lines such as \"I'm sorry, but I can't help with that\" are a chatbot declining a request. When one turns up in a finished text, the text around it was probably generated too and may be missing whatever the chatbot refused to write. Wikipedia's Signs of AI writing page lists refusals among the leftovers of chat output. The tool cannot know what should go in its place, so it only points it out.",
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

const CITATION =
  /:contentReference\[oaicite:\d+\]\{index=\d+\}|\[oaicite:\d+\]|(?<![A-Za-z0-9])?(?:cite?)?(?:turn\d+(?:search|news|view)\d+?)+?(?![A-Za-z0-9])|【\d+(?::\d+)?†[^】\n]{0,80}】/g;
const URL_START = /^(?:https?:\/\/|www\.)/i;
const TRACKING = /([?&])utm_source=(?:chatgpt\.com|openai)(?=[&#]|$)/gi;

const CITATION_MESSAGE =
  "This is a citation marker left over from a chatbot and means nothing to a reader.";
const TRACKING_MESSAGE =
  "This tracking tag was added by a chatbot and does nothing for the reader.";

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
    for (const m of text.slice(p.start, p.end).matchAll(TRACKING)) {
      let start = p.start + m.index;
      let end = start + m[0].length;
      // "?utm_source=x&a=1" keeps "?a=1"; "?utm_source=x" and "&utm_source=x" go whole.
      if (m[1] === "?" && text[end] === "&") {
        start++;
        end++;
      }
      const span = { start, end };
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
  summary: "This is a leftover citation marker or tracking tag from a chatbot.",
  why: 'When text is copied out of a chatbot, the markers it uses to point at its sources often come along: ":contentReference[oaicite:0]{index=0}", "turn0search0", "【4†source】", or "utm_source=chatgpt.com" added to links. They mean nothing outside the chat window and show that the text was pasted without being read. Wikipedia\'s Signs of AI writing page lists these markers. They are removed; the link itself is kept, minus the tracking tag.',
  readsProtected: true,
  examples: [
    {
      input:
        "The bridge opened in 1932.:contentReference[oaicite:0]{index=0} It is red [oaicite:1].",
      output: "The bridge opened in 1932. It is red.",
    },
    {
      input: "It opened in 1932 citeturn0search0turn0news2 and is red.",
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
