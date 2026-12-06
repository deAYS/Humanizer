#!/usr/bin/env node
import { readFile } from "node:fs/promises";
import { run } from "./main.ts";

async function readStdin(): Promise<string> {
  const chunks: Buffer[] = [];
  for await (const c of process.stdin) chunks.push(c as Buffer);
  return Buffer.concat(chunks).toString("utf8");
}

try {
  process.exitCode = await run(process.argv.slice(2), {
    stdin: readStdin,
    readFile: (p) => readFile(p, "utf8"),
    stdout: (s) => void process.stdout.write(s),
    stderr: (s) => void process.stderr.write(s),
  });
} catch (e) {
  process.stderr.write(`humanizer: ${e instanceof Error ? e.message : String(e)}
`);
  process.exitCode = 2;
}
