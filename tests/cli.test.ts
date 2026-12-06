import { spawnSync } from "node:child_process";
import { describe, expect, it } from "vitest";
import { formatReport } from "../src/cli/format.ts";
import { run } from "../src/cli/main.ts";
import { analyze } from "../src/core/index.ts";
import { rules } from "../src/rules/index.ts";

function harness(files: Record<string, string> = {}, stdin = "") {
  const out: string[] = [];
  const err: string[] = [];
  const io = {
    stdin: async () => stdin,
    readFile: async (p: string) => {
      const f = files[p];
      if (f === undefined) throw new Error(`ENOENT: ${p}`);
      return f;
    },
    stdout: (s: string) => out.push(s),
    stderr: (s: string) => err.push(s),
  };
  return { io, out: () => out.join(""), err: () => err.join("") };
}

const DIRTY = "Great question! The plan serves as a guide.";

describe("run", () => {
  it("lists findings for a file", async () => {
    const h = harness({ "a.md": DIRTY });
    expect(await run(["a.md"], h.io)).toBe(0);
    expect(h.out()).toMatch(/^a\.md:1:1 {2}\w+/m);
    expect(h.out()).toMatch(/\d+ findings? \(/);
    expect(h.err()).toBe("");
  });

  it("reads stdin when no file is given", async () => {
    const h = harness({}, DIRTY);
    expect(await run([], h.io)).toBe(0);
    expect(h.out()).toContain("<stdin>:1:1");
  });

  it("--fix prints fixed text on stdout and the report on stderr", async () => {
    const h = harness({ "a.md": DIRTY });
    expect(await run(["--fix", "a.md"], h.io)).toBe(0);
    expect(h.out()).not.toContain("Great question");
    expect(h.out()).not.toMatch(/findings? \(/);
    expect(h.err()).toMatch(/findings? \(/);
  });

  it("--fix --accept applies suggestions too", async () => {
    const plain = harness({ "a.md": DIRTY });
    await run(["--fix", "a.md"], plain.io);
    const acc = harness({ "a.md": DIRTY });
    await run(["--fix", "--accept", "a.md"], acc.io);
    expect(acc.out()).not.toBe(plain.out());
  });

  it("--accept without --fix exits 2", async () => {
    const h = harness({ "a.md": DIRTY });
    expect(await run(["--accept", "a.md"], h.io)).toBe(2);
    expect(h.err()).toContain("--accept");
  });

  it("--json prints file and findings", async () => {
    const h = harness({ "a.md": DIRTY });
    expect(await run(["--json", "a.md"], h.io)).toBe(0);
    const j = JSON.parse(h.out());
    expect(j.file).toBe("a.md");
    expect(j.findings.length).toBeGreaterThan(0);
    expect(j.output).toBeUndefined();
  });

  it("--json --fix includes output", async () => {
    const h = harness({ "a.md": DIRTY });
    await run(["--json", "--fix", "a.md"], h.io);
    const j = JSON.parse(h.out());
    expect(typeof j.output).toBe("string");
    expect(h.err()).toBe("");
  });

  it("--check exits 1 on a strong finding, 0 on clean text", async () => {
    const dirty = harness({ "a.md": DIRTY });
    expect(await run(["--check", "a.md"], dirty.io)).toBe(1);
    const clean = harness({ "b.md": "The cat sat on the mat." });
    expect(await run(["--check", "b.md"], clean.io)).toBe(0);
    expect(
      await run(["--check=all", "b.md"], harness({ "b.md": "The cat sat on the mat." }).io),
    ).toBe(0);
  });

  it("--check=all exits 1 on a weak-only finding but --check does not", async () => {
    const text = "## Early Life And Career\n\nHe was born in Ohio.\n";
    const analysis = analyze(text, rules);
    expect(analysis.findings.length).toBeGreaterThan(0);
    expect(analysis.findings.every((f) => f.signal === "weak")).toBe(true);
    expect(await run(["--check", "a.md"], harness({ "a.md": text }).io)).toBe(0);
    expect(await run(["--check=all", "a.md"], harness({ "a.md": text }).io)).toBe(1);
  });

  it("unknown flag exits 2", async () => {
    const h = harness();
    expect(await run(["--nope"], h.io)).toBe(2);
    expect(h.err()).toContain("--nope");
  });

  it("missing file exits 2", async () => {
    const h = harness();
    expect(await run(["gone.md"], h.io)).toBe(2);
    expect(h.err()).toContain("gone.md");
  });

  it("--help lists flags and has no em dash", async () => {
    const h = harness();
    expect(await run(["--help"], h.io)).toBe(0);
    for (const s of [
      "--fix",
      "--accept",
      "--json",
      "--check",
      "--version",
      "cat draft.txt | humanizer --fix",
      "humanizer --fix draft.txt",
      "In Windows PowerShell 5.1, pass the file name instead of piping",
    ]) {
      expect(h.out()).toContain(s);
    }
    // Piping in Windows PowerShell 5.1 drops non-ASCII characters, so help does not suggest it.
    expect(h.out()).not.toContain("Get-Content");
    expect(h.out()).not.toContain("\u2014");
  });

  it("--version prints the package version", async () => {
    const h = harness();
    expect(await run(["--version"], h.io)).toBe(0);
    expect(h.out().trim()).toMatch(/^\d+\.\d+\.\d+/);
  });
});

describe("formatReport", () => {
  it("reports 1-based line and column on three lines, CRLF as one break", () => {
    const text = "Fine line.\r\nAlso fine.\r\nThe plan serves as a guide.";
    const report = formatReport(analyze(text, rules), "f.txt");
    expect(report).toContain("f.txt:3:10 ");
  });

  it("puts strong findings first and ends with a summary", () => {
    const report = formatReport(analyze(DIRTY, rules), "f.txt");
    const lines = report.trimEnd().split("\n");
    expect(lines.at(-1)).toMatch(/^\d+ findings? \(\d+ fix(es)?, \d+ suggestions?, \d+ flags?\)$/);
  });

  it("says so when there are no findings", () => {
    const report = formatReport(analyze("The cat sat.", rules), "f.txt");
    expect(report).toContain("0 findings (0 fixes, 0 suggestions, 0 flags)");
  });
});

describe("installed entry file", () => {
  it("runs src/cli/bin.ts with --fix on standard input", () => {
    const result = spawnSync(process.execPath, ["src/cli/bin.ts", "--fix"], {
      cwd: new URL("..", import.meta.url),
      input: "Great question! The plan is ready.",
      encoding: "utf8",
    });
    expect(result.stderr).not.toContain("humanizer:");
    expect(result.status).toBe(0);
    expect(result.stdout.replace(/\r?\n$/, "")).toBe("The plan is ready.");
  });
});
