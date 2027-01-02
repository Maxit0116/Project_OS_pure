/**
 * Unified line-buffered NDJSON / JSON-RPC stream parser for coding CLI adapters.
 *
 * Wraps {@link NdjsonStreamParser} and a per-engine normalizer so callers get:
 * - partial-chunk resilience
 * - malformed-line warning events (non-fatal) without crashing the stream
 * - normalized tool / usage / session / result events via the normalizer
 */

import { NdjsonStreamParser, type NdjsonParseIssue } from "./ndjson.js";
import type { RuntimeStreamEvent, RuntimeUsage } from "./types.js";

export type StreamNormalizer = (raw: unknown) => RuntimeStreamEvent[];

export interface StreamEventParserOptions {
  /** Map one parsed JSON object into zero or more normalized events. */
  normalize: StreamNormalizer;
  /**
   * Optional prefix for malformed-line warning messages
   * (e.g. `"Claude Code"`, `"Codex"`, `"ACP"`).
   */
  label?: string;
}

/**
 * Incremental stdout consumer used by Claude Code, Codex, and ACP adapters.
 */
export class StreamEventParser {
  private readonly ndjson = new NdjsonStreamParser();
  private readonly normalize: StreamNormalizer;
  private readonly label: string;

  constructor(options: StreamEventParserOptions) {
    this.normalize = options.normalize;
    this.label = options.label?.trim() || "CLI stream";
  }

  /** Bytes still waiting for a newline (exposed for tests / diagnostics). */
  pending(): string {
    return this.ndjson.pending();
  }

  /**
   * Push a utf-8 chunk. Returns normalized events for complete lines plus any
   * non-fatal parse warnings for malformed complete lines.
   */
  push(chunk: string): RuntimeStreamEvent[] {
    const out: RuntimeStreamEvent[] = [];
    const onIssue = (issue: NdjsonParseIssue): void => {
      out.push(this.warningFromIssue(issue));
    };
    for (const raw of this.ndjson.push(chunk, onIssue)) {
      out.push(...this.safeNormalize(raw));
    }
    return out;
  }

  /** Flush any trailing buffered line after the stream ends. */
  flush(): RuntimeStreamEvent[] {
    const out: RuntimeStreamEvent[] = [];
    const onIssue = (issue: NdjsonParseIssue): void => {
      out.push(this.warningFromIssue(issue));
    };
    for (const raw of this.ndjson.flush(onIssue)) {
      out.push(...this.safeNormalize(raw));
    }
    return out;
  }

  private safeNormalize(raw: unknown): RuntimeStreamEvent[] {
    try {
      return this.normalize(raw);
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      return [
        {
          type: "error",
          message: `${this.label}: normalizer failed (${message})`,
          fatal: false,
        },
      ];
    }
  }

  private warningFromIssue(issue: NdjsonParseIssue): RuntimeStreamEvent {
    const preview =
      issue.line.length > 160 ? `${issue.line.slice(0, 160)}…` : issue.line;
    // Back-compat: still emit non-fatal `error`. Callers that want the X4-D
    // production vocabulary should map via `toProductionStreamEvents`, which
    // turns this into a `diagnostic` (+ kept non-fatal `error`).
    return {
      type: "error",
      message: `${this.label}: skipped malformed JSON line (${issue.error}): ${preview}`,
      fatal: false,
    };
  }

  /**
   * Same as {@link warningFromIssue} but returns a `diagnostic` event for
   * callers that prefer the X4-D production vocabulary at the parser edge.
   */
  diagnosticFromIssue(issue: NdjsonParseIssue): RuntimeStreamEvent {
    const preview =
      issue.line.length > 160 ? `${issue.line.slice(0, 160)}…` : issue.line;
    return {
      type: "diagnostic",
      message: `${this.label}: skipped malformed JSON line (${issue.error}): ${preview}`,
      code: "malformed_ndjson",
      severity: "warning",
    };
  }
}

/**
 * Extract assistant result text from a normalized event list.
 * Prefers an explicit `done` / `completed` result; otherwise concatenates
 * `text_delta` / `token` chunks (ACP streams) / messages (Claude / Codex).
 */
export function extractFinalResultText(
  events: readonly RuntimeStreamEvent[],
): string | undefined {
  let doneResult: string | undefined;
  const textParts: string[] = [];
  for (const event of events) {
    if (
      (event.type === "done" || event.type === "completed") &&
      event.result !== undefined
    ) {
      doneResult = event.result;
    } else if (
      (event.type === "text_delta" || event.type === "token") &&
      event.text
    ) {
      textParts.push(event.text);
    }
  }
  if (doneResult !== undefined) return doneResult;
  if (textParts.length === 0) return undefined;
  return textParts.join("");
}

/**
 * Merge usage events, preferring later updates (engines often emit partial
 * then final usage).
 */
export function extractLatestUsage(
  events: readonly RuntimeStreamEvent[],
): RuntimeUsage | undefined {
  let usage: RuntimeUsage | undefined;
  for (const event of events) {
    if (event.type === "usage") usage = event.usage;
    if (
      (event.type === "done" || event.type === "completed") &&
      event.usage
    ) {
      usage = event.usage;
    }
  }
  return usage;
}
