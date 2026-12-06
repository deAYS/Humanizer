import type { Analysis, Finding } from "../core/types.ts";

/** 1-based line and column of an offset. "\r\n" counts as one line break. */
export function lineCol(text: string, offset: number): { line: number; col: number } {
  let line = 1;
  let lineStart = 0;
  for (let i = 0; i < offset; i++) {
    const c = text.charCodeAt(i);
    if (c === 10) {
      line++;
      lineStart = i + 1;
    } else if (c === 13 && text.charCodeAt(i + 1) !== 10) {
      line++;
      lineStart = i + 1;
    }
  }
  return { line, col: offset - lineStart + 1 };
}

/** Strong findings first, then by position. */
export function sortFindings(findings: readonly Finding[]): Finding[] {
  return findings
    .map((f, i) => ({ f, i }))
    .sort((a, b) => {
      const s = Number(b.f.signal === "strong") - Number(a.f.signal === "strong");
      return s || a.f.span.start - b.f.span.start || a.i - b.i;
    })
    .map((x) => x.f);
}

function plural(n: number, one: string, many: string): string {
  return `${n} ${n === 1 ? one : many}`;
}

export function formatReport(analysis: Analysis, file: string): string {
  const lines: string[] = [];
  const count = { fix: 0, suggestion: 0, flag: 0 };
  for (const f of sortFindings(analysis.findings)) {
    count[f.kind]++;
    const { line, col } = lineCol(analysis.text, f.span.start);
    lines.push(`${file}:${line}:${col}  ${f.kind}  ${f.ruleId}  ${f.message}`);
  }
  const total = analysis.findings.length;
  lines.push(
    `${plural(total, "finding", "findings")} (${plural(count.fix, "fix", "fixes")}, ${plural(count.suggestion, "suggestion", "suggestions")}, ${plural(count.flag, "flag", "flags")})`,
  );
  return `${lines.join("\n")}\n`;
}
