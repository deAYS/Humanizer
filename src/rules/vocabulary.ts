import type { PhraseOption, PhrasePattern } from "./phrase.ts";
import { phraseRule } from "./phrase.ts";

/** Words that, right before a plural "serve as", make "are" ungrammatical or wrong. */
const NOT_BEFORE_ARE = "to|I|he|she|it|that|do|does|did|not|cannot|never";
/**
 * Words that take a bare verb, so "serve" after them is not a present-tense plural even with a
 * word or two between: "Let it serve as", "would also serve as".
 */
const BARE_VERB_BEFORE =
  "can|could|will|would|shall|should|may|might|must|let|lets|help|helps|helped|make|makes|made";

export const copulaAvoidance = phraseRule(
  {
    id: "copula-avoidance",
    name: '"Serves as" for "is"',
    category: "vocabulary",
    kind: "suggestion",
    signal: "strong",
    summary: '"Serves as", "stands as" or "boasts" is a roundabout way to say "is" or "has".',
    why: 'Chatbots tend to avoid plain "is" and "has". A museum "serves as a reminder", a town "boasts a harbour", a statue "stands as a symbol". Each is a longer way of saying "is" or "has", and the habit is listed on Wikipedia\'s Signs of AI writing page. Past tense is left alone, because "He served as mayor" describes a real office held. The plain verb is offered as a suggestion.',
    examples: [
      {
        input: "The museum serves as a reminder of the war. The towns boast a harbour.",
        output: "The museum is a reminder of the war. The towns have a harbour.",
      },
      {
        input: "Serves as the main entrance. The parks serve as a buffer.",
        output: "Is the main entrance. The parks are a buffer.",
      },
      {
        input:
          "He served as mayor. She boasts a lot. Serve as a mentor. They want to serve as a team.",
        flagged: [],
      },
      {
        input:
          "Let it serve as a lesson. It would also serve as a guide. I ask that he serve as the chair.",
        flagged: [],
      },
    ],
  },
  [
    {
      re: /\b(?:serves|stands) as (a|an|the)\b/,
      message: '"Serves as" is a roundabout way to say "is".',
      options: [{ label: "is", replacement: "is $1" }],
    },
    {
      // Needs a word before it, so a command such as "Serve as a mentor." is left alone.
      re: new RegExp(
        `(?<=\\w )(?<!\\b(?:${NOT_BEFORE_ARE}) |n['’]t )(?<!\\b(?:${BARE_VERB_BEFORE})(?: [\\w'’]+)? )\\b(?:serve|stand) as (a|an|the)\\b`,
      ),
      message: '"Serve as" is a roundabout way to say "are".',
      options: [{ label: "are", replacement: "are $1" }],
    },
    {
      re: /\bboasts (a|an)\b(?! (?:lot|bit|little|great deal)\b)/,
      message: '"Boasts" is a roundabout way to say "has".',
      options: [{ label: "has", replacement: "has $1" }],
    },
    {
      re: /\bboast (a|an)\b(?! (?:lot|bit|little|great deal)\b)/,
      message: '"Boast" is a roundabout way to say "have".',
      options: [{ label: "have", replacement: "have $1" }],
    },
  ],
);

function word(re: RegExp, shown: string, replacements: string[]): PhrasePattern {
  const options: PhraseOption[] = replacements.map((r) => ({ label: r, replacement: r }));
  return {
    re,
    message: `"${shown}" is a word chatbots overuse, and a plainer word says the same.`,
    options,
    skipProperNouns: true,
  };
}

const NOT_AFTER_ARTICLE = "(?<!\\b(?:a|an|the|this|that|our|its|their|his|her|my|your) )";
/**
 * "Showcase" and "showcases" are nouns as often as verbs ("glass showcases", "the annual
 * showcase"), so they are only taken where a verb is certain: after "to", or before an object.
 */
function showcaseVerb(form: string): RegExp {
  const object = "(?= (?:the|a|an|its|their|his|her|our|your|my|this|these|those|how|what)\\b)";
  return new RegExp(
    `${NOT_AFTER_ARTICLE}(?:(?<=\\bto )(?<!\\b(?:next|close|up) to )\\b${form}\\b|\\b${form}\\b${object})`,
  );
}
const AFTER_AUXILIARY = "(?<=\\b(?:has|have|had|was|were|been|be|is|are|being) (?:\\w+ )?)";

export const aiVocabulary = phraseRule(
  {
    id: "ai-vocabulary",
    name: "AI vocabulary",
    category: "vocabulary",
    kind: "suggestion",
    signal: "strong",
    summary: "This word is one chatbots use far more often than people do.",
    why: 'Some words turn up in chatbot writing much more often than in ordinary writing: "delve into", "showcase", "garner", "meticulous", "tapestry", "utilize", "pivotal". Any one of them is a normal English word, but together they give text a recognisable flavour. Wikipedia\'s Signs of AI writing page keeps a list of them and warns that it is the words themselves, not their synonyms, that stand out. Only words with a plain replacement that fits in context are listed here; others such as "landscape" or "robust" have common literal meanings and are left alone.',
    examples: [
      {
        input: "We delve into the data, which showcases a pivotal change.",
        output: "We look at the data, which shows an important change.",
      },
      {
        input:
          "The study garnered praise. It was meticulously planned and has showcased a tapestry of styles.",
        output:
          "The study gained praise. It was carefully planned and has displayed a mix of styles.",
      },
      {
        input: "A pivotal step: they utilized the old road.",
        output: "An important step: they used the old road.",
      },
      {
        input:
          "The festival is a showcase for local bands. The tapestry of the Last Supper hangs here.",
        flagged: [],
      },
      {
        input:
          "Jennifer Garner spoke. Pivotal Software was acquired. Glass showcases line the hall.",
        flagged: [],
      },
    ],
  },
  [
    word(/\bdelve into\b/, "delve into", ["look at", "examine"]),
    word(/\bdelves into\b/, "delves into", ["looks at", "examines"]),
    word(/\bdelved into\b/, "delved into", ["looked at", "examined"]),
    word(/\bdelving into\b/, "delving into", ["looking at", "examining"]),
    word(showcaseVerb("showcase"), "showcase", ["show", "display"]),
    word(showcaseVerb("showcases"), "showcases", ["shows", "displays"]),
    // "Displayed" fits the past tense and the participle alike: "the showcased paintings".
    word(new RegExp(`${AFTER_AUXILIARY}\\bshowcased\\b`), "showcased", ["displayed", "shown"]),
    word(/\bshowcased\b/, "showcased", ["displayed"]),
    word(/\bshowcasing\b/, "showcasing", ["showing", "displaying"]),
    word(/\bgarner\b/, "garner", ["gain", "get"]),
    word(/\bgarners\b/, "garners", ["gains", "gets"]),
    word(/\bgarnered\b/, "garnered", ["gained", "earned"]),
    word(/\bgarnering\b/, "garnering", ["gaining", "getting"]),
    word(/\bmeticulous\b/, "meticulous", ["careful", "thorough"]),
    word(/\bmeticulously\b/, "meticulously", ["carefully", "thoroughly"]),
    // "A tapestry of the Last Supper" is a real tapestry; "a tapestry of styles" is not.
    word(/\btapestry of\b(?! (?:the|a|an|his|her|their|its|st)\b)/, "tapestry of", [
      "mix of",
      "range of",
    ]),
    word(/\butili[sz]e\b/, "utilize", ["use"]),
    word(/\butili[sz]es\b/, "utilizes", ["uses"]),
    word(/\butili[sz]ed\b/, "utilized", ["used"]),
    word(/\butili[sz]ing\b/, "utilizing", ["using"]),
    word(/\bbolstered\b/, "bolstered", ["strengthened", "boosted"]),
    word(/\ba pivotal\b/, "pivotal", ["an important", "a central"]),
    word(/(?<!\ba )\bpivotal\b/, "pivotal", ["important", "central"]),
  ],
);
