/**
 * X9-A — Dead-End Assertion-Diff Hypothesis Pivot.
 *
 * When the dead-end breaker triggers (`deadEndCount >= 2` or a repeated
 * identical failing-test signature), deterministically extract the exact
 * failing assertion diff from recent tool outputs and inject a clean
 * **Hypothesis Pivot** that:
 *   (a) prints the exact `expected` vs `received` mismatch,
 *   (b) bans repeating the last failed edit pattern / no-op on the same file,
 *   (c) directs the model to trace the data flow producing `received`
 *       before its next edit.
 *
 * Hard-capped so it cannot burn the remaining turn budget with endless pivots.
 */

export const HYPOTHESIS_PIVOT_MARKER = "[HYPOTHESIS_PIVOT]";

/** Fire once the dead-end breaker has triggered this many times. */
export const HYPOTHESIS_PIVOT_DEAD_END_THRESHOLD = 2;

/**
 * Also fire when the same failing-test signature repeats this many times
 * (matches DeadEndCircuitBreaker failingSignatureHardBlockThreshold default).
 */
export const HYPOTHESIS_PIVOT_SIGNATURE_THRESHOLD = 3;

/** Cap Hypothesis Pivot injections per run. */
export const HYPOTHESIS_PIVOT_MAX_PER_RUN = 2;

/** Soft character budget (~250 tokens). */
export const HYPOTHESIS_PIVOT_MAX_CHARS = 250 * 4;

const EXPECTED_RE =
  /(?:^|\n)\s*(?:[-+*]?\s*)?(?:Expected|expected|expect(?:ed)?(?:\s+(?:value|result))?)\s*[:=]?\s*(.+)$/imu;
const RECEIVED_RE =
  /(?:^|\n)\s*(?:[-+*]?\s*)?(?:Received|received|actual|got)\s*[:=]?\s*(.+)$/imu;
const EXPECTED_TO_RE =
  /\bexpected\s+(.+?)\s+(?:to\s+(?:be|equal|deeply equal|strictly equal)|but\s+(?:received|got|was)|,?\s*received)\s+(.+?)(?:\s*$|\n)/i;
const ASSERTION_ERROR_RE =
  /AssertionError(?:\s*\[[^\]]*\])?:\s*([^\n]+)/i;
const FAIL_LOC_RE =
  /\bFAIL\s+([A-Za-z0-9_./\\-]+\.[A-Za-z0-9]+:\d+(?::\d+)?)/i;
const FILE_LINE_RE =
  /\b((?:src|lib|app|tests?|scripts?)\/[A-Za-z0-9_./-]+\.[A-Za-z0-9]+):(\d+)(?::\d+)?\b/;
const EXIT_STATUS_RE =
  /\b(?:exit(?:ed)?(?:\s+with)?(?:\s+code|\s+status)?|status|code)\s*[:=]?\s*(-?\d+)\b/i;
export interface AssertionDiff {
  expected: string | null;
  received: string | null;
  assertionError: string | null;
  failLocation: string | null;
  exitStatus: string | null;
  /** Compact one-line summary when structured fields are sparse. */
  summary: string;
}

export interface HypothesisPivotState {
  pivotsInjected: number;
  lastFailingOutput: string;
  lastEditPath: string | null;
  lastEditFingerprint: string | null;
  lastFailingSignature: string | null;
  consecutiveSameFailingSignature: number;
}

export function createHypothesisPivotState(): HypothesisPivotState {
  return {
    pivotsInjected: 0,
    lastFailingOutput: "",
    lastEditPath: null,
    lastEditFingerprint: null,
    lastFailingSignature: null,
    consecutiveSameFailingSignature: 0,
  };
}

function clip(value: string, max = 120): string {
  const compact = value.replace(/\s+/g, " ").trim();
  if (compact.length <= max) return compact;
  return `${compact.slice(0, max - 1)}…`;
}

function unwrapQuotes(value: string): string {
  const trimmed = value.trim().replace(/[,;]+$/u, "");
  if (
    (trimmed.startsWith("'") && trimmed.endsWith("'")) ||
    (trimmed.startsWith('"') && trimmed.endsWith('"')) ||
    (trimmed.startsWith("`") && trimmed.endsWith("`"))
  ) {
    return trimmed.slice(1, -1);
  }
  return trimmed;
}

/**
 * Deterministically extract expected vs received (+ assertion / FAIL / exit)
 * from recent tool / test output.
 */
export function extractAssertionDiff(output: string): AssertionDiff {
  const text = (output ?? "").replace(/\r\n/g, "\n");
  let expected: string | null = null;
  let received: string | null = null;

  const paired = EXPECTED_TO_RE.exec(text);
  if (paired) {
    expected = unwrapQuotes(paired[1] ?? "");
    received = unwrapQuotes(paired[2] ?? "");
  }

  // node:assert: `'item-04' !== 'item-03'` (actual !== expected)
  if (!expected || !received) {
    const ne = /['"`]([^'"`]+)['"`]\s*!==\s*['"`]([^'"`]+)['"`]/.exec(text);
    if (ne) {
      received = received ?? unwrapQuotes(ne[1] ?? "");
      expected = expected ?? unwrapQuotes(ne[2] ?? "");
    }
  }

  if (!expected) {
    const m = EXPECTED_RE.exec(text);
    if (m?.[1]) expected = unwrapQuotes(m[1]);
  }
  if (!received) {
    const m = RECEIVED_RE.exec(text);
    if (m?.[1]) received = unwrapQuotes(m[1]);
  }

  // node:assert / jest inline +/- diff often appears without labels.
  // node:assert prints `+ actual` / `- expected`.
  if (
    (!expected || !received) &&
    /(?:AssertionError|deepStrictEqual|strictEqual|\+ actual|\- expected)/i.test(
      text,
    )
  ) {
    const lines = text.split("\n").map((l) => l.trim()).filter(Boolean);
    let plus: string | null = null;
    let minus: string | null = null;
    for (const line of lines) {
      if (/^\+\s*/.test(line) && !/^\+\+\+/.test(line)) {
        plus = unwrapQuotes(line.replace(/^\+\s*/u, ""));
      } else if (/^(?:−|-)\s*/.test(line) && !/^---/.test(line)) {
        minus = unwrapQuotes(line.replace(/^(?:−|-)\s*/u, ""));
      }
    }
    if (minus && plus) {
      expected = expected ?? minus;
      received = received ?? plus;
    }
  }

  const assertionMatch = ASSERTION_ERROR_RE.exec(text);
  const assertionError = assertionMatch?.[1]
    ? clip(assertionMatch[1], 160)
    : null;

  let failLocation: string | null = null;
  const failLoc = FAIL_LOC_RE.exec(text);
  if (failLoc?.[1]) {
    failLocation = failLoc[1].replace(/\\/g, "/");
  } else {
    const fileLine = FILE_LINE_RE.exec(text);
    if (fileLine) {
      failLocation = `${fileLine[1]}:${fileLine[2]}`;
    }
  }

  const exitMatch = EXIT_STATUS_RE.exec(text);
  const exitStatus = exitMatch?.[1] ?? null;

  const summaryParts: string[] = [];
  if (expected !== null || received !== null) {
    summaryParts.push(
      `expected=${expected !== null ? JSON.stringify(clip(expected, 80)) : "?"} ` +
        `received=${received !== null ? JSON.stringify(clip(received, 80)) : "?"}`,
    );
  } else if (assertionError) {
    summaryParts.push(assertionError);
  } else {
    const fallback = text
      .split("\n")
      .map((l) => l.trim())
      .find((l) =>
        /AssertionError|Expected|Received|FAIL\b|not equal|deepStrictEqual/i.test(
          l,
        ),
      );
    summaryParts.push(clip(fallback ?? "(no assertion captured)", 160));
  }
  if (failLocation) summaryParts.push(`at ${failLocation}`);
  if (exitStatus !== null) summaryParts.push(`exit=${exitStatus}`);

  return {
    expected: expected !== null ? clip(expected, 160) : null,
    received: received !== null ? clip(received, 160) : null,
    assertionError,
    failLocation,
    exitStatus,
    summary: summaryParts.join(" | "),
  };
}

export function observeHypothesisPivotFailingOutput(input: {
  state: HypothesisPivotState;
  output: string;
  /** Optional precomputed failing-test signature fingerprint. */
  signature?: string | null;
}): void {
  const blob = (input.output ?? "").trim();
  if (blob) {
    input.state.lastFailingOutput = blob.slice(0, 8_000);
  }
  if (input.signature) {
    if (input.state.lastFailingSignature === input.signature) {
      input.state.consecutiveSameFailingSignature += 1;
    } else {
      input.state.lastFailingSignature = input.signature;
      input.state.consecutiveSameFailingSignature = 1;
    }
  }
}

export function observeHypothesisPivotEdit(input: {
  state: HypothesisPivotState;
  path?: string | null;
  fingerprint?: string | null;
  /** Successful non-noop edits clear the edit-ban latch target. */
  ok?: boolean;
  noOp?: boolean;
}): void {
  const path = (input.path ?? "").trim().replace(/\\/g, "/");
  if (path) input.state.lastEditPath = path;
  if (input.fingerprint) input.state.lastEditFingerprint = input.fingerprint;
  // Keep last path even on success — pivot bans *repeating the last failed*
  // pattern; success still updates the "last edit" reference.
  void input.ok;
  void input.noOp;
}

/**
 * True when dead-end pressure warrants a Hypothesis Pivot and the per-run
 * budget is not exhausted.
 */
export function shouldInjectHypothesisPivot(input: {
  state: HypothesisPivotState;
  deadEndCount: number;
  /** From DeadEndCircuitBreaker.getConsecutiveSameFailingSignature(). */
  consecutiveSameFailingSignature?: number;
  deadEndThreshold?: number;
  signatureThreshold?: number;
  maxPerRun?: number;
}): boolean {
  const max = input.maxPerRun ?? HYPOTHESIS_PIVOT_MAX_PER_RUN;
  if (input.state.pivotsInjected >= max) return false;

  const deadEndThreshold =
    input.deadEndThreshold ?? HYPOTHESIS_PIVOT_DEAD_END_THRESHOLD;
  if (input.deadEndCount >= deadEndThreshold) return true;

  const sigThreshold =
    input.signatureThreshold ?? HYPOTHESIS_PIVOT_SIGNATURE_THRESHOLD;
  const sigCount = Math.max(
    input.consecutiveSameFailingSignature ?? 0,
    input.state.consecutiveSameFailingSignature,
  );
  return sigCount >= sigThreshold;
}

/**
 * Build the Hypothesis Pivot directive and mark the state as injected.
 */
export function buildHypothesisPivotMessage(input: {
  state: HypothesisPivotState;
  /** Optional override output blob (defaults to state.lastFailingOutput). */
  output?: string;
  deadEndCount?: number;
}): string {
  const output = (input.output ?? input.state.lastFailingOutput ?? "").trim();
  const diff = extractAssertionDiff(output);

  const expectedLine =
    diff.expected !== null
      ? `expected: ${JSON.stringify(diff.expected)}`
      : "expected: (not captured)";
  const receivedLine =
    diff.received !== null
      ? `received: ${JSON.stringify(diff.received)}`
      : "received: (not captured)";

  const banTarget = input.state.lastEditPath
    ? `\`${input.state.lastEditPath}\``
    : "the same file/region";

  const lines = [
    `${HYPOTHESIS_PIVOT_MARKER} Stop spinning — isolate the assertion diff before your next edit.`,
    `Assertion mismatch: ${expectedLine} vs ${receivedLine}`,
    diff.failLocation ? `Fail location: ${diff.failLocation}` : undefined,
    diff.exitStatus !== null ? `Exit status: ${diff.exitStatus}` : undefined,
    diff.assertionError && !diff.expected
      ? `AssertionError: ${diff.assertionError}`
      : undefined,
    `BAN: Do NOT repeat the last failed / no-op edit pattern on ${banTarget}.`,
    `Next step: trace the exact data flow that produces the actual value ` +
      `(received${diff.received !== null ? `=${JSON.stringify(diff.received)}` : ""}) ` +
      `from input → transform → return, then make one targeted edit that changes that value.`,
  ].filter(Boolean) as string[];

  input.state.pivotsInjected += 1;

  const body = lines.join("\n");
  if (body.length <= HYPOTHESIS_PIVOT_MAX_CHARS) return body;
  return `${body.slice(0, HYPOTHESIS_PIVOT_MAX_CHARS - 1)}…`;
}

export function hypothesisPivotEvent(input: {
  turn: number;
  timestamp: string;
  pivotIndex: number;
  deadEndCount: number;
  expected: string | null;
  received: string | null;
}): {
  kind: "hypothesis_pivot";
  turn: number;
  timestamp: string;
  pivotIndex: number;
  deadEndCount: number;
  expected: string | null;
  received: string | null;
} {
  return {
    kind: "hypothesis_pivot",
    turn: input.turn,
    timestamp: input.timestamp,
    pivotIndex: input.pivotIndex,
    deadEndCount: input.deadEndCount,
    expected: input.expected,
    received: input.received,
  };
}

