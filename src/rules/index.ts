import type { Rule } from "../core/types.ts";
import { hedgingDisclaimer, vagueAttribution } from "./attribution.ts";
import {
  aiSelfReference,
  chatCloser,
  chatOpener,
  chatPreamble,
  citationArtifact,
  knowledgeCutoff,
  refusal,
} from "./chat.ts";
import {
  additionallyOpener,
  importantToNote,
  negativeParallelism,
  ratherThan,
  sectionSummary,
} from "./filler.ts";
import { placeholder } from "./placeholders.ts";
import { emDash } from "./punctuation.ts";
import { challengesOutlook, inflatedSignificance, superficialIng } from "./significance.ts";
import { aiVocabulary, copulaAvoidance } from "./vocabulary.ts";

/** Every rule, in the order the rules index lists them. Ids are unique and kebab-case. */
export const rules: readonly Rule[] = [
  chatOpener,
  chatPreamble,
  chatCloser,
  aiSelfReference,
  refusal,
  citationArtifact,
  knowledgeCutoff,
  importantToNote,
  sectionSummary,
  additionallyOpener,
  copulaAvoidance,
  aiVocabulary,
  inflatedSignificance,
  superficialIng,
  vagueAttribution,
  hedgingDisclaimer,
  negativeParallelism,
  ratherThan,
  challengesOutlook,
  emDash,
  placeholder,
];
