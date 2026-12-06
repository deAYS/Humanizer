import { phraseRule } from "./phrase.ts";

export const vagueAttribution = phraseRule(
  {
    id: "vague-attribution",
    name: "Vague attribution",
    category: "attribution",
    kind: "flag",
    signal: "strong",
    summary: "This credits a claim to unnamed experts or sources the reader cannot check.",
    why: 'Chatbots often back a claim with someone who is never named: "experts say", "observers have noted", "industry reports suggest", "it is widely believed". The phrase sounds like a source but gives the reader nothing to look up, and Wikipedia\'s Signs of AI writing page lists it as a common pattern. Name the source or drop the attribution; the tool cannot know which.',
    examples: [
      {
        input: "Experts say the bridge is safe, and observers have noted its beauty.",
        flagged: ["Experts say", "observers have noted"],
      },
      {
        input: "It is widely regarded as the oldest bridge, according to several publications.",
        flagged: ["It is widely regarded", "several publications"],
      },
      {
        input: "The engineers say the bridge is safe. Dr. Lee and two experts inspected it.",
        flagged: [],
      },
    ],
  },
  [
    { re: /\bindustry reports\b/ },
    { re: /\bobservers have (?:noted|cited)\b/ },
    { re: /\bexperts (?:argue|say|believe|note)\b/ },
    { re: /\bsome critics argue\b/ },
    { re: /\bseveral (?:sources|publications)(?: (?:say|note|report))?\b/ },
    { re: /\bit(?:['’]s| is) widely (?:believed|considered|regarded)\b/ },
  ],
);

export const hedgingDisclaimer = phraseRule(
  {
    id: "hedging-disclaimer",
    name: "Hedging disclaimer",
    category: "attribution",
    kind: "flag",
    signal: "strong",
    summary: "This phrase admits the sources are thin instead of saying what is known.",
    why: 'When a chatbot has little to go on, it says so in stock phrases: "while specific details are limited", "based on available information", "in the provided sources". In a finished text these lines point back at the chatbot\'s own search results rather than at anything the reader can see. Wikipedia\'s Signs of AI writing page lists them. Either find the facts or cut the sentence; the tool only points it out.',
    examples: [
      {
        input:
          "While specific details are limited, based on available information the bridge is old.",
        flagged: ["While specific details are limited", "based on available information"],
      },
      {
        input: "The plans are not widely documented in the provided sources.",
        flagged: ["not widely documented", "in the provided sources"],
      },
      {
        input: "Details are limited to members. The information is available online.",
        flagged: [],
      },
    ],
  },
  [
    { re: /\bwhile specific details are (?:limited|scarce)\b/ },
    { re: /\bnot widely (?:available|documented|disclosed)\b/ },
    { re: /\bbased on (?:the )?available information\b/ },
    { re: /\bin the (?:provided|available) (?:sources|search results)\b/ },
    { re: /\bdoes not by itself establish\b/ },
  ],
);
