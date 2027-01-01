/**
 * AG-08 Stuck-Loop Breaker
 *
 * Fingerprints tool calls + error outputs across turns (stripping timestamps /
 * line noise). Detects repeated identical failures and oscillating A→B→A edits
 * with no test progress. Emits structured intervention directives: first a
 * concrete strategy-switch / reflection system message; after the escalation
 * budget is exhausted, a graceful halt with a structured diagnostic report.
 */

import { createHash } from "node:crypto";

import type {
  StuckLoopBreakerOptions,
  StuckLoopDiagnosticReport,
  StuckLoopIntervention,
  StuckLoopReason,
  ToolCallObservation,
} from "./types.js";

const DEFAULT_CONSECUTIVE_FAILURE_THRESHOLD = 3;
const DEFAULT_ESCALATION_BUDGET = 1;
const DEFAULT_OSCILLATION_MIN_STEPS = 3;
const DEFAULT_HISTORY_LIMIT = 16;

/** ISO-8601 / common log timestamps. */
const TIMESTAMP_RE =
  /\b\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:?\d{2})?\b/g;

/** Relative durations / elapsed markers that thrash between runs. */
const DURATION_RE =
  /\b\d+(?:\.\d+)?\s*(?:ms|s|sec|secs|seconds|m|min|minutes)\b/gi;

/** ANSI escape sequences. */
const ANSI_RE = /\u001b\[[0-9;]*[A-Za-z]/g;

/** Absolute paths → basename so sandbox tmp dirs do not break fingerprints. */
const ABS_PATH_RE = /(?:\/(?:tmp|var|private|Users|home|opt)\/[^\s:'"]+)/g;

/** Line/column noise: `:12:34`, `(12,34)`, `line 12`. */
const LINE_COL_RE =
  /(?::\d+:\d+\b)|(?:\(\d+,\s*\d+\))|(?:\bline\s+\d+\b)|(?:\bcol(?:umn)?\s*\d+\b)/gi;

/** Hex / uuid-ish run ids. */
const HEX_ID_RE =
  /\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b/gi;

const STACK_FRAME_RE = /^\s+at\s+.+$/gm;

export function normalizeText(input: string): string {
  return input
    .replace(ANSI_RE, "")
    .replace(TIMESTAMP_RE, "<ts>")
    .replace(DURATION_RE, "<dur>")
    .replace(HEX_ID_RE, "<id>")
    .replace(ABS_PATH_RE, (match) => {
      const parts = match.split("/").filter(Boolean);
      return parts.length > 0 ? `<path>/${parts[parts.length - 1]}` : "<path>";
    })
    .replace(LINE_COL_RE, ":<loc>")
    .replace(STACK_FRAME_RE, "  at <frame>")
    .replace(/\r\n/g, "\n")
    .replace(/[ \t]+$/gm, "")
    .replace(/\n{3,}/g, "\n\n")
    .trim()
    .toLowerCase();
}

function stableStringify(value: unknown): string {
  if (value === null || typeof value !== "object") {
    return JSON.stringify(value);
  }
  if (Array.isArray(value)) {
    return `[${value.map((item) => stableStringify(item)).join(",")}]`;
  }
  const record = value as Record<string, unknown>;
  const keys = Object.keys(record).sort();
  return `{${keys
    .map((key) => `${JSON.stringify(key)}:${stableStringify(record[key])}`)
    .join(",")}}`;
}

function hashFingerprint(parts: readonly string[]): string {
  return createHash("sha256").update(parts.join("\u0000")).digest("hex").slice(0, 24);
}

/**
 * Normalize + fingerprint a tool call with its error/result output.
 * Failures and successes use different prefixes so a later success clears the
 * consecutive-failure streak without matching a prior failure fingerprint.
 */
export function fingerprintToolObservation(
  observation: ToolCallObservation,
): string {
  const failed = observation.isError === true || observation.ok === false;
  const argsNorm = normalizeText(
    stableStringify(observation.arguments ?? {}),
  );
  const contentNorm = normalizeText(observation.content);
  const filesNorm = (observation.modifiedFiles ?? [])
    .map((path) => normalizeText(path))
    .sort()
    .join(",");
  return hashFingerprint([
    failed ? "fail" : "ok",
    normalizeText(observation.toolName),
    argsNorm,
    contentNorm,
    filesNorm,
  ]);
}

function isFailure(observation: ToolCallObservation): boolean {
  return observation.isError === true || observation.ok === false;
}

function isEditLike(observation: ToolCallObservation): boolean {
  const name = observation.toolName.toLowerCase();
  return (
    name.includes("edit") ||
    name.includes("patch") ||
    name.includes("write") ||
    (observation.modifiedFiles?.length ?? 0) > 0
  );
}

function editSignature(observation: ToolCallObservation): string {
  const files = (observation.modifiedFiles ?? [])
    .map((path) => normalizeText(path))
    .sort()
    .join("|");
  const argsNorm = normalizeText(stableStringify(observation.arguments ?? {}));
  // Combine files + args so A→B→A toggles on the same path still diverge.
  const combined = [files, argsNorm].filter(Boolean).join("::");
  return combined || normalizeText(observation.toolName);
}

function buildReflectionMessage(input: {
  reason: StuckLoopReason;
  fingerprint: string;
  consecutiveCount: number;
}): string {
  const common =
    `Stuck-loop breaker: detected ${input.reason} ` +
    `(fingerprint=${input.fingerprint}, streak=${input.consecutiveCount}).`;
  if (input.reason === "oscillating_edits") {
    return (
      `${common} Stop oscillating between the same edits. ` +
      `Switch strategy: re-read the failing diagnostics, form one concrete hypothesis, ` +
      `change a different surface (or add a failing regression test first), ` +
      `and do not re-apply a previously failed patch.`
    );
  }
  return (
    `${common} Stop repeating the same failing tool call. ` +
    `Switch strategy: inspect the normalized error, try a different command or file, ` +
    `gather new evidence (diagnostics / search), and avoid re-running an identical argv set.`
  );
}

function buildDiagnosticReport(input: {
  reason: StuckLoopReason;
  fingerprint: string;
  consecutiveCount: number;
  reflectionCount: number;
  escalationBudget: number;
  recentFingerprints: readonly string[];
  observationCount: number;
  now: string;
}): StuckLoopDiagnosticReport {
  return {
    reason: input.reason,
    fingerprint: input.fingerprint,
    consecutiveCount: input.consecutiveCount,
    reflectionCount: input.reflectionCount,
    escalationBudget: input.escalationBudget,
    recentFingerprints: [...input.recentFingerprints],
    observationCount: input.observationCount,
    summary:
      `Agent halted after ${input.reason}: fingerprint ${input.fingerprint} ` +
      `repeated ${input.consecutiveCount} time(s) with ${input.reflectionCount}/` +
      `${input.escalationBudget} reflections exhausted.`,
    generatedAt: input.now,
  };
}

interface PendingStuck {
  reason: StuckLoopReason;
  fingerprint: string;
  consecutiveCount: number;
}

/**
 * Stateful stuck-loop detector for long-running unattended coding sessions.
 */
export class StuckLoopBreaker {
  private readonly consecutiveFailureThreshold: number;
  private readonly escalationBudget: number;
  private readonly oscillationMinSteps: number;
  private readonly historyLimit: number;
  private readonly now: () => string;

  private readonly fingerprints: string[] = [];
  private readonly editSignatures: string[] = [];
  private consecutiveFailureCount = 0;
  private lastFailureFingerprint: string | null = null;
  private reflectionCount = 0;
  private observationCount = 0;
  /** Fingerprints already escalated at least once (reflection emitted). */
  private readonly reflectedFingerprints = new Set<string>();

  constructor(options: StuckLoopBreakerOptions = {}) {
    this.consecutiveFailureThreshold =
      options.consecutiveFailureThreshold ??
      DEFAULT_CONSECUTIVE_FAILURE_THRESHOLD;
    this.escalationBudget =
      options.escalationBudget ?? DEFAULT_ESCALATION_BUDGET;
    this.oscillationMinSteps =
      options.oscillationMinSteps ?? DEFAULT_OSCILLATION_MIN_STEPS;
    this.historyLimit = options.historyLimit ?? DEFAULT_HISTORY_LIMIT;
    this.now = options.now ?? (() => new Date().toISOString());
  }

  /** Number of reflection interventions already emitted. */
  getReflectionCount(): number {
    return this.reflectionCount;
  }

  getObservationCount(): number {
    return this.observationCount;
  }

  /**
   * Ingest one tool observation and return an intervention directive.
   * Callers should inject `systemMessage` into the next model turn on
   * `reflect`, and stop the run on `halt`.
   */
  observe(observation: ToolCallObservation): StuckLoopIntervention {
    this.observationCount += 1;
    const fingerprint = fingerprintToolObservation(observation);
    this.pushFingerprint(fingerprint);

    if (observation.testProgress === true) {
      this.resetFailureStreak();
      this.editSignatures.length = 0;
      return { kind: "none" };
    }

    // X8-A: a real successful tool call (especially green test/build) clears
    // any prior identical-failure streak, including schema-framing noise.
    if (!isFailure(observation)) {
      this.resetFailureStreak();
      if (isEditLike(observation)) {
        this.editSignatures.push(editSignature(observation));
        if (this.editSignatures.length > this.historyLimit) {
          this.editSignatures.splice(
            0,
            this.editSignatures.length - this.historyLimit,
          );
        }
      }
      const oscillation = this.detectOscillation();
      return oscillation ? this.escalate(oscillation) : { kind: "none" };
    }

    // X8-A: pre-execution schema-validation errors are transient framing
    // failures (empty `{}`, missing required fields). Track them for
    // diagnostics but never escalate to stuck_loop halt — they are not
    // genuine infinite execution loops. A later successful call clears.
    if (observation.schemaValidationError === true) {
      return { kind: "none" };
    }

    if (isEditLike(observation)) {
      this.editSignatures.push(editSignature(observation));
      if (this.editSignatures.length > this.historyLimit) {
        this.editSignatures.splice(
          0,
          this.editSignatures.length - this.historyLimit,
        );
      }
    }

    const stuck = this.detectStuck(observation, fingerprint);
    if (!stuck) {
      return { kind: "none" };
    }

    return this.escalate(stuck);
  }

  /** Reset consecutive-failure streak (e.g. after a successful verification). */
  reset(): void {
    this.resetFailureStreak();
    this.editSignatures.length = 0;
  }

  private detectStuck(
    observation: ToolCallObservation,
    fingerprint: string,
  ): PendingStuck | null {
    if (isFailure(observation)) {
      if (this.lastFailureFingerprint === fingerprint) {
        this.consecutiveFailureCount += 1;
      } else {
        this.lastFailureFingerprint = fingerprint;
        this.consecutiveFailureCount = 1;
      }
      if (this.consecutiveFailureCount >= this.consecutiveFailureThreshold) {
        return {
          reason: "repeated_failure",
          fingerprint,
          consecutiveCount: this.consecutiveFailureCount,
        };
      }
    } else {
      this.resetFailureStreak();
    }

    const oscillation = this.detectOscillation();
    if (oscillation) return oscillation;
    return null;
  }

  /**
   * Detect A→B→A (or longer alternation) over recent edit signatures with no
   * intervening testProgress.
   */
  private detectOscillation(): PendingStuck | null {
    const min = this.oscillationMinSteps;
    if (this.editSignatures.length < min) return null;
    const window = this.editSignatures.slice(-Math.max(min, 4));
    // Classic A→B→A
    if (window.length >= 3) {
      const a = window[window.length - 3]!;
      const b = window[window.length - 2]!;
      const c = window[window.length - 1]!;
      if (a === c && a !== b) {
        return {
          reason: "oscillating_edits",
          fingerprint: hashFingerprint(["osc", a, b, c]),
          consecutiveCount: 3,
        };
      }
    }
    // Longer A→B→A→B
    if (window.length >= 4) {
      const w0 = window[window.length - 4]!;
      const w1 = window[window.length - 3]!;
      const w2 = window[window.length - 2]!;
      const w3 = window[window.length - 1]!;
      if (w0 === w2 && w1 === w3 && w0 !== w1) {
        return {
          reason: "oscillating_edits",
          fingerprint: hashFingerprint(["osc4", w0, w1, w2, w3]),
          consecutiveCount: 4,
        };
      }
    }
    return null;
  }

  private escalate(stuck: PendingStuck): StuckLoopIntervention {
    const alreadyReflected = this.reflectedFingerprints.has(stuck.fingerprint);
    if (!alreadyReflected && this.reflectionCount < this.escalationBudget) {
      this.reflectionCount += 1;
      this.reflectedFingerprints.add(stuck.fingerprint);
      // After reflecting, shrink the streak so the same fingerprint must
      // re-accumulate to the threshold before the next escalation step.
      if (stuck.reason === "repeated_failure") {
        this.consecutiveFailureCount = 0;
      }
      if (stuck.reason === "oscillating_edits") {
        this.editSignatures.length = 0;
      }
      return {
        kind: "reflect",
        reason: stuck.reason,
        fingerprint: stuck.fingerprint,
        consecutiveCount: stuck.consecutiveCount,
        systemMessage: buildReflectionMessage(stuck),
      };
    }

    const reason: StuckLoopReason =
      alreadyReflected || this.reflectionCount >= this.escalationBudget
        ? "escalation_exhausted"
        : stuck.reason;

    const report = buildDiagnosticReport({
      reason,
      fingerprint: stuck.fingerprint,
      consecutiveCount: stuck.consecutiveCount,
      reflectionCount: this.reflectionCount,
      escalationBudget: this.escalationBudget,
      recentFingerprints: this.fingerprints,
      observationCount: this.observationCount,
      now: this.now(),
    });

    return {
      kind: "halt",
      reason,
      fingerprint: stuck.fingerprint,
      consecutiveCount: stuck.consecutiveCount,
      diagnosticReport: report,
    };
  }

  private pushFingerprint(fingerprint: string): void {
    this.fingerprints.push(fingerprint);
    if (this.fingerprints.length > this.historyLimit) {
      this.fingerprints.splice(0, this.fingerprints.length - this.historyLimit);
    }
  }

  private resetFailureStreak(): void {
    this.consecutiveFailureCount = 0;
    this.lastFailureFingerprint = null;
  }
}

export function createStuckLoopBreaker(
  options?: StuckLoopBreakerOptions,
): StuckLoopBreaker {
  return new StuckLoopBreaker(options);
}
