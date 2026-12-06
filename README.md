```
 _   _ _   _ __  __    _    _   _ ___ __________ ____
| | | | | | |  \/  |  / \  | \ | |_ _|__  / ____|  _ \
| |_| | | | | |\/| | / _ \ |  \| || |  / /|  _| | |_) |
|  _  | |_| | |  | |/ ___ \| |\  || | / /_| |___|  _ <
|_| |_|\___/|_|  |_/_/   \_\_| \_|___/____|_____|_| \_\
```

Humanizer finds the writing habits that make text read as machine-written. It removes the leftovers that are safe to remove, suggests edits for the rest, and marks sentences you should rewrite yourself.

**Use it in your browser: https://deays.github.io/Humanizer/**

It runs entirely in the page. Your text is not sent anywhere.

## What it does

Paste a draft and every match is sorted into one of three groups:

| Group               | What happens                               | Examples                                                                                                            |
| ------------------- | ------------------------------------------ | ------------------------------------------------------------------------------------------------------------------- |
| Fixed automatically | removed by default, each one can be undone | "Great question!", "As an AI language model,", leftover `oaicite` markers and `utm_source=chatgpt.com`              |
| Suggestions         | nothing changes until you accept           | "serves as" to "is", "delve into" to "look at", em dashes, "It's important to note that", "I hope this helps!"      |
| Worth a second look | marked, no automatic fix                   | inflated significance, vague attribution ("Experts say"), "not just X, but Y", rule of three, unfilled placeholders |

Only edits that cannot change what you meant are applied by default. Anything that depends on context is a suggestion.

Each rule has its own page with examples: https://deays.github.io/Humanizer/rules/

## What it does not do

- It does not judge who wrote a text. It looks for habits, and people have them too.
- It will not get text past AI detectors, and it is not built to. Detectors look at statistical features that these rules are not designed to change.
- It does not rewrite your text with a language model. Every change comes from a rule you can read.

If you want a chatbot to do the rewriting, the page has a **Copy rewrite prompt** button. It builds a prompt listing each flagged sentence and what is wrong with it.

## Command line

Node 22.18 or newer.

```sh
npm install -g https://github.com/deAYS/Humanizer/releases/latest/download/humanizer.tgz

humanizer draft.md                  # list what it found
humanizer --fix draft.md            # print the text with fixes applied
humanizer --fix --accept draft.md   # also accept the first option of every suggestion
humanizer --json draft.md           # findings as JSON
humanizer --check draft.md          # exit 1 if a strong pattern is left
humanizer --check=all draft.md      # exit 1 on any finding
```

With no file it reads standard input:

```sh
cat draft.txt | humanizer --fix
```

With `--fix`, the cleaned text goes to standard output and the report to standard error, so the output can be piped or redirected.

In Windows PowerShell 5.1, pass the file name instead of piping, and use PowerShell 7 if you redirect the output: 5.1 drops characters such as em dashes on the way in and out.

## How it works

The engine first marks text no rule may touch: fenced and inline code, indented code blocks after a blank line, URLs, email addresses and front matter. It then splits the rest into paragraphs and sentences, runs every rule, and returns findings with exact character offsets. Applying a set of edits is one pass over the original text, so the result and the change view always agree. A fix that falls inside quotation marks is downgraded to a suggestion.

Each rule is data plus a small detector, and its examples double as its tests. See [CONTRIBUTING.md](CONTRIBUTING.md) to add or tune one, and [docs/design.md](docs/design.md) for the decisions behind the project.

```sh
npm install
npm run dev        # the web page at http://localhost:5173/Humanizer/
npm test
npm run build      # site into dist/
```

## Credits and licences

The rules adapt material from [Signs of AI writing](https://en.wikipedia.org/wiki/Wikipedia:Signs_of_AI_writing) by Wikipedia editors, licensed [CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0/). The rule data in [`src/rules`](src/rules) carries the same licence (see [`src/rules/LICENSE`](src/rules/LICENSE)). Everything else is [MIT](LICENSE).
