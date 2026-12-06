#!/usr/bin/env node
import { readFile } from "node:fs/promises";
import { pathToFileURL } from "node:url";
import { acceptAll, analyze, apply, defaultChoices } from "../core/index.ts";
import { rules } from "../rules/index.ts";
import { formatReport, sortFindings } from "./format.ts";

export interface IO {
  stdin: () => Promise<string>;
  readFile: (path: string) => Promise<string>;
  stdout: (s: string) => void;
  stderr: (s: string) => void;
}

const HELP = `humanizer: find machine-writing patterns in prose

Usage: humanizer [flags] [file]

With no file, reads standard input.

Flags:
  --fix        print the text with the safe fixes applied
  --accept     with --fix, also take the first option of every suggestion
  --json       print findings as JSON ({ file, findings, output? })
  --check      exit 1 if any strong finding remains
  --check=all  exit 1 if any finding remains
  --help       show this help
  --version    show the version

Examples:
  humanizer notes.md
  cat draft.txt | humanizer --fix
  Get-Content draft.txt | humanizer --fix
`;

async function version(): Promise<string> {
  const raw = await readFile(new URL("../../package.json", import.meta.url), "utf8");
  return (JSON.parse(raw) as { version: string }).version;
}

export async function run(argv: string[], io: IO): Promise<number> {
  let fix = false;
  let accept = false;
  let json = false;
  let check: "strong" | "all" | null = null;
  let file: string | null = null;

  for (const arg of argv) {
    if (arg === "--help" || arg === "-h") {
      io.stdout(HELP);
      return 0;
    }
    if (arg === "--version" || arg === "-v") {
      io.stdout(`${await version()}\n`);
      return 0;
    }
    if (arg === "--fix") fix = true;
    else if (arg === "--accept") accept = true;
    else if (arg === "--json") json = true;
    else if (arg === "--check") check = "strong";
    else if (arg === "--check=all") check = "all";
    else if (arg.startsWith("-") && arg !== "-") {
      io.stderr(`humanizer: unknown flag ${arg}. Try --help.\n`);
      return 2;
    } else if (file === null) file = arg;
    else {
      io.stderr("humanizer: only one file at a time.\n");
      return 2;
    }
  }
  if (accept && !fix) {
    io.stderr("humanizer: --accept needs --fix.\n");
    return 2;
  }

  let text: string;
  try {
    text = file === null || file === "-" ? await io.stdin() : await io.readFile(file);
  } catch (e) {
    io.stderr(`humanizer: cannot read ${file}: ${e instanceof Error ? e.message : String(e)}\n`);
    return 2;
  }

  const name = file === null || file === "-" ? "<stdin>" : file;
  const analysis = analyze(text, rules);
  let output: string | undefined;
  let remaining = analysis.findings;

  if (fix) {
    const result = apply(analysis, accept ? acceptAll(analysis) : defaultChoices(analysis));
    output = result.text;
    const gone = new Set([...result.applied, ...result.covered]);
    remaining = analysis.findings.filter((f) => !gone.has(f.id));
  }

  if (json) {
    const findings = sortFindings(analysis.findings);
    io.stdout(
      `${JSON.stringify(output === undefined ? { file: name, findings } : { file: name, findings, output }, null, 2)}\n`,
    );
  } else if (output !== undefined) {
    io.stdout(output);
    io.stderr(formatReport(analysis, name));
  } else {
    io.stdout(formatReport(analysis, name));
  }

  if (check === "all" && remaining.length > 0) return 1;
  if (check === "strong" && remaining.some((f) => f.signal === "strong")) return 1;
  return 0;
}

async function readStdin(): Promise<string> {
  const chunks: Buffer[] = [];
  for await (const c of process.stdin) chunks.push(c as Buffer);
  return Buffer.concat(chunks).toString("utf8");
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  run(process.argv.slice(2), {
    stdin: readStdin,
    readFile: (p) => readFile(p, "utf8"),
    stdout: (s) => void process.stdout.write(s),
    stderr: (s) => void process.stderr.write(s),
  }).then(
    (code) => {
      process.exitCode = code;
    },
    (e) => {
      process.stderr.write(`humanizer: ${e instanceof Error ? e.message : String(e)}\n`);
      process.exitCode = 2;
    },
  );
}
