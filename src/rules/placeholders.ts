import { phraseRule } from "./phrase.ts";

export const placeholder = phraseRule(
  {
    id: "placeholder",
    name: "Unfilled placeholder",
    category: "placeholders",
    kind: "flag",
    signal: "strong",
    summary: "This is a placeholder that was meant to be replaced with real details.",
    why: 'Chatbots fill gaps they cannot know with placeholders: "[Your Name]", "[Insert date]", "{{company}}", "INSERT_LINK_HERE", "YYYY-MM-DD". When one is still there in the finished text, the reader sees a gap where a detail should be. Wikipedia\'s Signs of AI writing page lists leftover placeholders. Only you know what goes in each one, so they are pointed out, not changed.',
    examples: [
      {
        input: "Dear [Recipient Name], the meeting is on YYYY-MM-DD. Regards, [Your Name]",
        flagged: ["[Recipient Name]", "YYYY-MM-DD", "[Your Name]"],
      },
      {
        input: "Hello {{first_name}}, see INSERT_LINK_HERE or [URL].",
        flagged: ["{{first_name}}", "INSERT_LINK_HERE", "[URL]"],
      },
      {
        input:
          "See [your account](https://example.com). Dates use the YYYY-MM-DD format. Press insert_mode.",
        flagged: [],
      },
    ],
  },
  [
    { re: /\[(?:Your|Insert|Company|Client|Recipient)\b[^\]\n]{0,40}\](?![([])/ },
    { re: /\{\{[^{}\n]{1,40}\}\}/ },
    { re: /\bINSERT_[A-Z_]+/, caseSensitive: true },
    {
      re: /(?<!\b(?:the|in|as|a|use|using) )\bYYYY-MM-DD\b(?! (?:format|form|notation|style)\b)/,
      caseSensitive: true,
    },
    { re: /\[(?:Name|Date|Link|URL)\](?![([])/ },
  ],
);
