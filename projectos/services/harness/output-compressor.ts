/**
 * X1-B — Structured test & compiler output compressor.
 *
 * Strips ANSI/spinners, detects common runners, extracts failures + diffs +
 * innermost project-local stack frames, deduplicates identical signatures,
 * and guarantees a hard `maxChars` cap (default 3500).
 */

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

export type DetectedRunner =
  | "vitest"
  | "jest"
  | "node-test"
  | "tsc"
  | "eslint"
  | "pytest"
  | "go-test"
  | "cargo-test"
  | "unknown";

export interface CompressToolOutputOptions {
  /** Hard character budget for the compressed string (default 3500). */
  maxChars?: number;
  /** Optional workspace root used to prefer project-local stack frames. */
  workspaceRoot?: string;
  /** Preserve an unrecognized short raw tail instead of forcing structure. */
  rawTailFallback?: boolean;
}

export interface CompressToolOutputResult {
  text: string;
  runner: DetectedRunner;
  originalChars: number;
  compressedChars: number;
  reductionRatio: number;
  summary?: string;
  failedTests: string[];
  stackFrames: string[];
  dedupedSignatures: Array<{ signature: string; count: number }>;
}

export const DEFAULT_COMPRESS_MAX_CHARS = 3500;

// ---------------------------------------------------------------------------
// ANSI / spinner strip
// ---------------------------------------------------------------------------

const ANSI_RE =
  // eslint-disable-next-line no-control-regex
  /[\u001B\u009B][[\]()#;?]*(?:(?:(?:[a-zA-Z\d]*(?:;[a-zA-Z\d]*)*)?\u0007)|(?:(?:\d{1,4}(?:;\d{0,4})*)?[\dA-PR-TZcf-ntqry=><~]))/gu;

const SPINNER_CHARS_RE = /[⠋⠙⠹⠸⠼⠴⠦⠧⠇⠏◐◓◑◒⣾⣽⣻⢿⡿⣟⣯⣷]/gu;

export function stripAnsi(text: string): string {
  return text.replace(ANSI_RE, "");
}

export function stripProgressSpinners(text: string): string {
  // Drop lines that are mostly spinner glyphs / carriage-return progress.
  const lines = text.replace(/\r/gu, "\n").split("\n");
  const kept: string[] = [];
  for (const line of lines) {
    const cleaned = line.replace(SPINNER_CHARS_RE, "").trim();
    if (!cleaned) continue;
    // Progress bars like `[=====>   ] 40%` without other content.
    if (/^\[?=*>?\s*\]?\s*\d{1,3}%\s*$/u.test(cleaned)) continue;
    if (/^(?:Downloading|Installing|Progress)\b.*\d+%$/iu.test(cleaned)) {
      continue;
    }
    kept.push(line.replace(SPINNER_CHARS_RE, ""));
  }
  return kept.join("\n");
}

export function normalizeToolOutput(raw: string): string {
  return stripProgressSpinners(stripAnsi(raw)).replace(/\r\n/gu, "\n");
}

// ---------------------------------------------------------------------------
// Runner detection
// ---------------------------------------------------------------------------

export function detectRunner(text: string): DetectedRunner {
  if (
    /\bvitest\b/iu.test(text) ||
    (/\bTest Files\b/u.test(text) && /\bTests\b/u.test(text))
  ) {
    return "vitest";
  }
  if (/\bjest\b/iu.test(text) || /\bTests:\s+\d+\s+failed/iu.test(text)) {
    return "jest";
  }
  if (
    /(?:#|ℹ)\s*tests\s+\d+/u.test(text) ||
    /\bnode\s+--test\b/iu.test(text) ||
    /\bTAP version\b/u.test(text)
  ) {
    return "node-test";
  }
  if (/\berror TS\d+\b/u.test(text) || /\btsc\b.*\berror\b/iu.test(text)) {
    return "tsc";
  }
  if (/\beslint\b/iu.test(text) || /\b\d+:\d+\s+error\s+/u.test(text) && /\b✖\b/u.test(text)) {
    return "eslint";
  }
  if (/\bpytest\b/iu.test(text) || /\bFAILED\b.*=+/u.test(text) && /\btest_/u.test(text)) {
    return "pytest";
  }
  if (/\bgo test\b/iu.test(text) || /\b--- FAIL:/u.test(text) && /\bFAIL\t/u.test(text)) {
    return "go-test";
  }
  if (
    /\bcargo test\b/iu.test(text) ||
    /\btest result:.*FAILED\b/iu.test(text) ||
    /\bleft:\s*`/u.test(text) && /\bright:\s*`/u.test(text)
  ) {
    return "cargo-test";
  }
  return "unknown";
}

// ---------------------------------------------------------------------------
// Extraction helpers
// ---------------------------------------------------------------------------

function extractSummary(text: string, runner: DetectedRunner): string | undefined {
  const patterns: RegExp[] = [];
  if (runner === "vitest" || runner === "unknown") {
    patterns.push(/\bTests\b[^\n]*/iu);
    patterns.push(/\bTest Files\b[^\n]*/iu);
  }
  if (runner === "jest" || runner === "unknown") {
    patterns.push(/\bTests:\s+[^\n]+/iu);
    patterns.push(/\bTest Suites:\s+[^\n]+/iu);
  }
  if (runner === "node-test" || runner === "unknown") {
    patterns.push(/(?:#|ℹ)\s*tests\s+\d+[^\n]*/u);
    patterns.push(/(?:#|ℹ)\s*fail(?:ures?)?\s+\d+[^\n]*/u);
    patterns.push(/(?:#|ℹ)\s*pass(?:es)?\s+\d+[^\n]*/u);
  }
  if (runner === "tsc" || runner === "unknown") {
    patterns.push(/Found \d+ error[^\n]*/iu);
  }
  if (runner === "eslint" || runner === "unknown") {
    patterns.push(/✖\s+\d+\s+problem[^\n]*/iu);
  }
  if (runner === "pytest" || runner === "unknown") {
    patterns.push(/={3,}.*\d+\s+failed.*={3,}/iu);
    patterns.push(/\d+\s+failed,\s+\d+\s+passed/iu);
  }
  if (runner === "go-test" || runner === "unknown") {
    patterns.push(/^FAIL\t.+$/mu);
    patterns.push(/^ok\t.+$/mu);
  }
  if (runner === "cargo-test" || runner === "unknown") {
    patterns.push(/test result:[^\n]+/iu);
  }

  for (const pattern of patterns) {
    const match = text.match(pattern);
    if (match?.[0]) return match[0].trim();
  }

  // Generic fallback counts.
  const failed = text.match(/(\d+)\s+failed/iu);
  const passed = text.match(/(\d+)\s+passed/iu);
  if (failed || passed) {
    return `passed=${passed?.[1] ?? "?"}; failed=${failed?.[1] ?? "?"}`;
  }
  return undefined;
}

function extractFailedTests(text: string, runner: DetectedRunner): string[] {
  const names: string[] = [];
  const push = (name: string): void => {
    const cleaned = name.trim().replace(/\s+/gu, " ");
    if (cleaned && !names.includes(cleaned)) names.push(cleaned);
  };

  if (runner === "vitest" || runner === "jest" || runner === "unknown") {
    for (const match of text.matchAll(
      /(?:✕|×|✖|FAIL(?:ED)?)\s+(.+?)(?:\s+\d+\s*ms)?$/gmu,
    )) {
      push(match[1]!);
    }
    for (const match of text.matchAll(/^\s*●\s+(.+)$/gmu)) {
      push(match[1]!);
    }
  }
  if (runner === "node-test" || runner === "unknown") {
    for (const match of text.matchAll(/^not ok\s+\d+\s+(.+)$/gmu)) {
      push(match[1]!);
    }
  }
  if (runner === "pytest" || runner === "unknown") {
    for (const match of text.matchAll(/^FAILED\s+(\S+)/gmu)) {
      push(match[1]!);
    }
  }
  if (runner === "go-test" || runner === "unknown") {
    for (const match of text.matchAll(/^--- FAIL:\s+(\S+)/gmu)) {
      push(match[1]!);
    }
  }
  if (runner === "cargo-test" || runner === "unknown") {
    for (const match of text.matchAll(
      /^test\s+(\S+)\s+\.\.\.\s+FAILED$/gmu,
    )) {
      push(match[1]!);
    }
  }
  return names.slice(0, 40);
}

function extractDiffLines(text: string): string[] {
  const lines = text.split("\n");
  const out: string[] = [];
  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i]!;
    if (
      /Expected\s*:/iu.test(line) ||
      /Received\s*:/iu.test(line) ||
      /Expected:|Received:/u.test(line) ||
      /^\s*(?:[-+])\s*(?:Expected|Received|actual|expected)\b/iu.test(line) ||
      /AssertionError/u.test(line) ||
      /left:\s*`/u.test(line) ||
      /right:\s*`/u.test(line) ||
      /AssertionError:.*!=/u.test(line) ||
      /E\s+assert\b/u.test(line)
    ) {
      out.push(line.trimEnd());
      // Keep a couple of following indented diff lines.
      for (let j = 1; j <= 3 && i + j < lines.length; j += 1) {
        const next = lines[i + j]!;
        if (/^\s*[-+<>]/.test(next) || /^\s{2,}\S/.test(next)) {
          out.push(next.trimEnd());
        } else {
          break;
        }
      }
    }
  }
  return dedupePreserveOrder(out).slice(0, 40);
}

function isNoiseFrame(frame: string): boolean {
  return (
    /node_modules\//u.test(frame) ||
    /node:internal\//u.test(frame) ||
    /node:vm\//u.test(frame) ||
    /\/vitest\//u.test(frame) ||
    /\/jest-circus\//u.test(frame) ||
    /\/jest-runner\//u.test(frame) ||
    /\(internal\//u.test(frame)
  );
}

function extractStackFrames(text: string, limit = 3): string[] {
  const frames: string[] = [];
  for (const match of text.matchAll(
    /^\s*at\s+(?:(.+?)\s+\()?((?:file:\/\/)?[^)\s]+):(\d+):(\d+)\)?$/gmu,
  )) {
    const fn = match[1]?.trim();
    const file = match[2]!;
    const line = match[3]!;
    const col = match[4]!;
    const frame = fn
      ? `at ${fn} (${file}:${line}:${col})`
      : `at ${file}:${line}:${col}`;
    if (isNoiseFrame(frame)) continue;
    frames.push(frame);
  }

  // Python / pytest style.
  for (const match of text.matchAll(
    /^\s*File\s+"([^"]+)",\s+line\s+(\d+)(?:,\s+in\s+(\S+))?/gmu,
  )) {
    const file = match[1]!;
    if (/site-packages\//u.test(file) || /\/pytest\//u.test(file)) continue;
    const frame = match[3]
      ? `File "${file}", line ${match[2]}, in ${match[3]}`
      : `File "${file}", line ${match[2]}`;
    frames.push(frame);
  }

  // Keep innermost project-local frames (last N after filtering).
  return frames.slice(-limit);
}

function normalizeSignature(text: string): string {
  return text
    .replace(/\s+/gu, " ")
    .replace(/:\d+:\d+/gu, ":?:?:")
    .replace(/\bline\s+\d+\b/giu, "line ?")
    .trim();
}

function collectErrorSignatures(text: string): Array<{ signature: string; count: number }> {
  const counts = new Map<string, { signature: string; count: number }>();
  const patterns = [
    /^.*\berror TS\d+:.*$/gmu,
    /^.*\bError:\s+.+$/gmu,
    /^.*\bAssertionError:.*$/gmu,
    /^.*\bFAIL(?:ED)?\s+.+$/gmu,
    /^\s*[✖×✕].+$/gmu,
  ];
  for (const pattern of patterns) {
    for (const match of text.matchAll(pattern)) {
      const raw = match[0]!.trim();
      if (raw.length < 8 || raw.length > 240) continue;
      const key = normalizeSignature(raw);
      const existing = counts.get(key);
      if (existing) existing.count += 1;
      else counts.set(key, { signature: raw, count: 1 });
    }
  }
  return [...counts.values()]
    .sort((a, b) => b.count - a.count || a.signature.localeCompare(b.signature))
    .slice(0, 30);
}

function dedupePreserveOrder(items: string[]): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const item of items) {
    if (seen.has(item)) continue;
    seen.add(item);
    out.push(item);
  }
  return out;
}

function hardCap(text: string, maxChars: number): string {
  if (text.length <= maxChars) return text;
  const marker = "\n…(truncated)\n";
  const budget = Math.max(0, maxChars - marker.length);
  // Prefer keeping the head (summary) and a small tail.
  const headBudget = Math.floor(budget * 0.72);
  const tailBudget = budget - headBudget;
  return `${text.slice(0, headBudget).trimEnd()}${marker}${text.slice(-tailBudget).trimStart()}`;
}

// ---------------------------------------------------------------------------
// Public API
// ---------------------------------------------------------------------------

/**
 * Compress noisy test/compiler tool output into a structured, budgeted string.
 */
export function compressToolOutput(
  rawOutput: string,
  opts: CompressToolOutputOptions = {},
): CompressToolOutputResult {
  const maxChars = Math.max(256, opts.maxChars ?? DEFAULT_COMPRESS_MAX_CHARS);
  const originalChars = rawOutput?.length ?? 0;
  const cleaned = normalizeToolOutput(rawOutput ?? "");
  const runner = detectRunner(cleaned);

  const useRawFallback =
    opts.rawTailFallback !== false &&
    (runner === "unknown" || cleaned.length <= Math.min(maxChars, 800));

  if (useRawFallback && runner === "unknown") {
    const text = hardCap(cleaned.trimEnd() + (cleaned.endsWith("\n") ? "" : "\n"), maxChars);
    return {
      text,
      runner,
      originalChars,
      compressedChars: text.length,
      reductionRatio:
        originalChars === 0 ? 0 : Number((1 - text.length / originalChars).toFixed(4)),
      failedTests: [],
      stackFrames: [],
      dedupedSignatures: [],
    };
  }

  const summary = extractSummary(cleaned, runner);
  const failedTests = extractFailedTests(cleaned, runner);
  const diffs = extractDiffLines(cleaned);
  const stackFrames = extractStackFrames(cleaned, 3);
  const dedupedSignatures = collectErrorSignatures(cleaned);

  const sections: string[] = [];
  sections.push(`## Compressed ${runner} output`);
  if (summary) {
    sections.push("", "### Summary", summary);
  }
  if (failedTests.length > 0) {
    sections.push(
      "",
      "### Failed tests",
      ...failedTests.map((name) => `- ${name}`),
    );
  }
  if (diffs.length > 0) {
    sections.push("", "### Expected vs actual", "```", ...diffs, "```");
  }
  if (stackFrames.length > 0) {
    sections.push(
      "",
      "### Innermost project stack frames",
      ...stackFrames.map((frame) => `- ${frame}`),
    );
  }
  if (dedupedSignatures.length > 0) {
    sections.push("", "### Error signatures");
    for (const item of dedupedSignatures) {
      const suffix = item.count > 1 ? ` (×${item.count})` : "";
      sections.push(`- ${item.signature}${suffix}`);
    }
  }

  // If structured extraction found almost nothing, fall back to a cleaned tail.
  const structuredEmpty =
    !summary &&
    failedTests.length === 0 &&
    diffs.length === 0 &&
    stackFrames.length === 0 &&
    dedupedSignatures.length === 0;

  let text: string;
  if (structuredEmpty) {
    text = hardCap(cleaned.trimEnd() + "\n", maxChars);
  } else {
    text = hardCap(`${sections.join("\n").trimEnd()}\n`, maxChars);
  }

  const result: CompressToolOutputResult = {
    text,
    runner,
    originalChars,
    compressedChars: text.length,
    reductionRatio:
      originalChars === 0
        ? 0
        : Number((1 - text.length / Math.max(originalChars, 1)).toFixed(4)),
    failedTests,
    stackFrames,
    dedupedSignatures,
  };
  if (summary !== undefined) result.summary = summary;
  return result;
}
