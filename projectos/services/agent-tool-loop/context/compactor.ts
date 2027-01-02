/**
 * V27 Track A — KV-cache-safe long-horizon stale tool-output compactor.
 *
 * Deterministic, zero-LLM-cost compaction for long agent runs. Unlike the
 * V10-4/V11-1 watermark micro-compactor (harness/context-compactor.ts) and
 * AG-05 structured session compaction, this module:
 *
 *   1. NEVER mutates message[0] (system) or message[1] (initial user task) —
 *      the prompt-cache prefix stays byte-identical.
 *   2. Only stubs **older** read-only tool outputs (`read_file`, `grep`,
 *      `glob`, `bash`, and their aliases) beyond `keepRecentTurns`.
 *   3. Preserves ALL `edit_file` / `write_file` diffs, error diagnostics
 *      (`isError`), and the latest `keepRecentTurns` turns verbatim.
 *
 * Triggers when estimated prompt tokens exceed `tokenThreshold` **or**
 * conversation turns exceed `turnThreshold` (defaults: 24k tokens / 12 turns).
 */

import type { AgentLoopMessage, AgentToolCallRequest } from "../types.js";

/** Immutable KV-cache prefix length (system + initial user task). */
export const LONG_HORIZON_IMMUTABLE_PREFIX = 2;

/** Read-only tools whose bulky outputs may be stubbed when stale. */
export const COMPACTABLE_READ_TOOLS = new Set([
  "read_file",
  "read",
  "grep",
  "grep_search",
  "glob",
  "glob_files",
  "bash",
  "run_shell",
  "shell",
  "list_dir",
]);

/** Mutation tools whose outputs must remain verbatim. */
export const PRESERVE_EDIT_TOOLS = new Set([
  "edit_file",
  "write_file",
  "edit_patch",
  "apply_multi_file_patch",
  "multi_file_patch",
  "refactor_symbol",
]);

export interface LongHorizonCompactionConfig {
  /** Defaults to true. */
  enabled?: boolean;
  /** Estimated-token trigger (default 24_000). */
  tokenThreshold?: number;
  /** Turn-count trigger after the immutable prefix (default 12). */
  turnThreshold?: number;
  /** Keep this many most-recent turns verbatim (default 6). */
  keepRecentTurns?: number;
  /**
   * Only stub read-only tool results at least this many characters
   * (default 400). Tiny outputs are left alone.
   */
  minCharsToCompact?: number;
}

export interface ResolvedLongHorizonCompactionConfig {
  enabled: boolean;
  tokenThreshold: number;
  turnThreshold: number;
  keepRecentTurns: number;
  minCharsToCompact: number;
}

export interface LongHorizonCompactionResult {
  messages: AgentLoopMessage[];
  compacted: boolean;
  /** How many tool-result messages were replaced with stubs. */
  compactedToolOutputs: number;
  /** Total characters removed (before − after across stubbed bodies). */
  compactedCharsSaved: number;
  /** Always true when compaction succeeds (prefix byte-identical). */
  prefixPreserved: boolean;
  tokensBefore: number;
  tokensAfter: number;
  reason: string;
}

export const DEFAULT_LONG_HORIZON_COMPACTION: ResolvedLongHorizonCompactionConfig =
  {
    enabled: true,
    tokenThreshold: 24_000,
    turnThreshold: 12,
    keepRecentTurns: 6,
    minCharsToCompact: 400,
  };

/** Rough tokens ≈ ceil(chars / 4), minimum 1 for non-empty strings. */
export function estimateTokensFromText(text: string): number {
  if (!text) return 0;
  return Math.max(1, Math.ceil(text.length / 4));
}

export function estimateMessageTokens(message: AgentLoopMessage): number {
  let total = estimateTokensFromText(message.content);
  if (message.role === "assistant" && message.toolCalls) {
    for (const call of message.toolCalls) {
      total += estimateTokensFromText(call.name);
      total += estimateTokensFromText(JSON.stringify(call.arguments));
      total += estimateTokensFromText(call.id);
    }
  }
  if (message.role === "tool") {
    total += estimateTokensFromText(message.toolCallId);
  }
  return total;
}

export function estimateMessagesTokens(
  messages: readonly AgentLoopMessage[],
): number {
  return messages.reduce((sum, message) => sum + estimateMessageTokens(message), 0);
}

export function resolveLongHorizonCompactionConfig(
  raw?: boolean | LongHorizonCompactionConfig,
): ResolvedLongHorizonCompactionConfig {
  if (raw === false) {
    return { ...DEFAULT_LONG_HORIZON_COMPACTION, enabled: false };
  }
  if (raw === undefined || raw === true) {
    return { ...DEFAULT_LONG_HORIZON_COMPACTION };
  }
  return {
    enabled: raw.enabled !== false,
    tokenThreshold:
      raw.tokenThreshold ?? DEFAULT_LONG_HORIZON_COMPACTION.tokenThreshold,
    turnThreshold:
      raw.turnThreshold ?? DEFAULT_LONG_HORIZON_COMPACTION.turnThreshold,
    keepRecentTurns:
      raw.keepRecentTurns ?? DEFAULT_LONG_HORIZON_COMPACTION.keepRecentTurns,
    minCharsToCompact:
      raw.minCharsToCompact ?? DEFAULT_LONG_HORIZON_COMPACTION.minCharsToCompact,
  };
}

function cloneMessage(message: AgentLoopMessage): AgentLoopMessage {
  if (message.role === "assistant") {
    return {
      role: "assistant",
      content: message.content,
      ...(message.toolCalls
        ? {
            toolCalls: message.toolCalls.map((call) => ({
              id: call.id,
              name: call.name,
              arguments: { ...call.arguments },
            })),
          }
        : {}),
    };
  }
  if (message.role === "tool") {
    return {
      role: "tool",
      toolCallId: message.toolCallId,
      content: message.content,
      ...(message.isError ? { isError: true } : {}),
    };
  }
  return { role: message.role, content: message.content };
}

function cloneMessages(messages: readonly AgentLoopMessage[]): AgentLoopMessage[] {
  return messages.map(cloneMessage);
}

function messagesEqual(a: AgentLoopMessage, b: AgentLoopMessage): boolean {
  if (a.role !== b.role) return false;
  if (a.content !== b.content) return false;
  if (a.role === "tool" && b.role === "tool") {
    return (
      a.toolCallId === b.toolCallId && Boolean(a.isError) === Boolean(b.isError)
    );
  }
  if (a.role === "assistant" && b.role === "assistant") {
    const left = a.toolCalls ?? [];
    const right = b.toolCalls ?? [];
    if (left.length !== right.length) return false;
    for (let i = 0; i < left.length; i += 1) {
      if (
        left[i]!.id !== right[i]!.id ||
        left[i]!.name !== right[i]!.name ||
        JSON.stringify(left[i]!.arguments) !==
          JSON.stringify(right[i]!.arguments)
      ) {
        return false;
      }
    }
  }
  return true;
}

/**
 * Segment conversation turns after the immutable prefix.
 * A turn is either a lone user/system/assistant message, or an assistant
 * with tool_calls plus the immediately following matching tool results.
 */
export function segmentTurnsAfterPrefix(
  messages: readonly AgentLoopMessage[],
): number[][] {
  const turns: number[][] = [];
  let i = Math.min(LONG_HORIZON_IMMUTABLE_PREFIX, messages.length);
  while (i < messages.length) {
    const msg = messages[i]!;
    if (
      msg.role === "assistant" &&
      msg.toolCalls &&
      msg.toolCalls.length > 0
    ) {
      const pending = new Set(msg.toolCalls.map((call) => call.id));
      const group = [i];
      let j = i + 1;
      while (
        j < messages.length &&
        messages[j]!.role === "tool" &&
        pending.size > 0
      ) {
        const toolMsg = messages[j] as Extract<
          AgentLoopMessage,
          { role: "tool" }
        >;
        if (!pending.has(toolMsg.toolCallId)) break;
        pending.delete(toolMsg.toolCallId);
        group.push(j);
        j += 1;
      }
      turns.push(group);
      i = j;
      continue;
    }
    turns.push([i]);
    i += 1;
  }
  return turns;
}

function findToolCall(
  messages: readonly AgentLoopMessage[],
  toolCallId: string,
  beforeIndex: number,
): AgentToolCallRequest | undefined {
  for (let i = beforeIndex - 1; i >= 0; i -= 1) {
    const message = messages[i]!;
    if (message.role !== "assistant" || !message.toolCalls) continue;
    const found = message.toolCalls.find((call) => call.id === toolCallId);
    if (found) return found;
  }
  return undefined;
}

function asString(value: unknown): string | undefined {
  return typeof value === "string" && value.length > 0 ? value : undefined;
}

function asNumber(value: unknown): number | undefined {
  return typeof value === "number" && Number.isFinite(value) ? value : undefined;
}

function tryParseJson(content: string): Record<string, unknown> | null {
  const trimmed = content.trim();
  if (!trimmed.startsWith("{") && !trimmed.startsWith("[")) return null;
  try {
    const parsed = JSON.parse(trimmed) as unknown;
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
      return parsed as Record<string, unknown>;
    }
  } catch {
    return null;
  }
  return null;
}

function formatCharCount(n: number): string {
  return n.toLocaleString("en-US");
}

function extractLineRange(content: string): string | undefined {
  const numbered = content.match(/^\s*(\d+)\|/m);
  const numberedEnd = [...content.matchAll(/^\s*(\d+)\|/gm)];
  if (numbered && numberedEnd.length > 0) {
    const start = numbered[1]!;
    const end = numberedEnd[numberedEnd.length - 1]![1]!;
    return `${start}-${end}`;
  }
  const json = tryParseJson(content);
  if (json) {
    const start = asNumber(json.startLine) ?? asNumber(json.offset);
    const end = asNumber(json.endLine);
    if (start !== undefined && end !== undefined) return `${start}-${end}`;
    if (start !== undefined) return `${start}-?`;
  }
  // Fallback: count non-empty lines as 1-N.
  const lineCount = content.split(/\r?\n/u).length;
  if (lineCount > 0) return `1-${lineCount}`;
  return undefined;
}

function normalizeToolLabel(name: string): string {
  if (name === "read" || name === "read_file") return "read_file";
  if (name === "grep_search" || name === "grep") return "grep";
  if (name === "glob_files" || name === "glob") return "glob";
  if (name === "run_shell" || name === "shell" || name === "bash") return "bash";
  if (name === "list_dir") return "list_dir";
  return name;
}

/**
 * Build a concise structured stub for a stale read-only tool output.
 * Shape example:
 *   `[compacted read_file src/foo.ts lines 1-120 (4,200 chars) — re-read if needed]`
 */
export function buildStaleToolOutputStub(input: {
  toolName: string;
  args: Record<string, unknown>;
  content: string;
}): string {
  const label = normalizeToolLabel(input.toolName);
  const chars = input.content.length;
  const charPart = `(${formatCharCount(chars)} chars)`;

  if (label === "read_file") {
    const path =
      asString(input.args.path) ??
      asString(tryParseJson(input.content)?.path) ??
      "unknown";
    const lines = extractLineRange(input.content) ?? "?";
    return `[compacted read_file ${path} lines ${lines} ${charPart} — re-read if needed]`;
  }

  if (label === "grep") {
    const pattern =
      asString(input.args.pattern) ??
      asString(input.args.query) ??
      "*";
    return `[compacted grep pattern="${pattern}" ${charPart} — re-run if needed]`;
  }

  if (label === "glob") {
    const pattern =
      asString(input.args.pattern) ??
      asString(input.args.glob) ??
      asString(input.args.query) ??
      "*";
    return `[compacted glob pattern="${pattern}" ${charPart} — re-run if needed]`;
  }

  if (label === "bash") {
    const cmd =
      asString(input.args.command) ??
      (Array.isArray(input.args.cmd)
        ? input.args.cmd.map(String).join(" ")
        : undefined) ??
      "unknown";
    const clipped = cmd.length > 80 ? `${cmd.slice(0, 79)}…` : cmd;
    return `[compacted bash ${JSON.stringify(clipped)} ${charPart} — re-run if needed]`;
  }

  if (label === "list_dir") {
    const path =
      asString(input.args.path) ??
      asString(input.args.dir) ??
      ".";
    return `[compacted list_dir ${path} ${charPart} — re-list if needed]`;
  }

  return `[compacted ${label} ${charPart} — re-invoke if needed]`;
}

function isAlreadyCompacted(content: string): boolean {
  return content.startsWith("[compacted ");
}

function shouldCompactToolResult(input: {
  toolName: string;
  content: string;
  isError?: boolean;
  minCharsToCompact: number;
}): boolean {
  if (input.isError) return false;
  if (PRESERVE_EDIT_TOOLS.has(input.toolName)) return false;
  if (!COMPACTABLE_READ_TOOLS.has(input.toolName)) return false;
  if (isAlreadyCompacted(input.content)) return false;
  // Preserve edit/write-looking payloads even if mislabeled.
  if (
    /^(?:diff --git |@@ |\+\+\+ |--- )/m.test(input.content) &&
    /edit_file|write_file|hunk/i.test(input.toolName)
  ) {
    return false;
  }
  if (input.content.length < input.minCharsToCompact) return false;
  return true;
}

export function shouldTriggerLongHorizonCompaction(
  messages: readonly AgentLoopMessage[],
  config: ResolvedLongHorizonCompactionConfig,
): { trigger: boolean; reason: string; tokens: number; turns: number } {
  const tokens = estimateMessagesTokens(messages);
  const turns = segmentTurnsAfterPrefix(messages).length;
  if (tokens > config.tokenThreshold) {
    return {
      trigger: true,
      reason: `token threshold ${tokens} > ${config.tokenThreshold}`,
      tokens,
      turns,
    };
  }
  if (turns > config.turnThreshold) {
    return {
      trigger: true,
      reason: `turn threshold ${turns} > ${config.turnThreshold}`,
      tokens,
      turns,
    };
  }
  return {
    trigger: false,
    reason: `idle (tokens=${tokens}, turns=${turns})`,
    tokens,
    turns,
  };
}

/**
 * Compact stale read-only tool outputs while preserving the KV-cache prefix,
 * recent turns, edit diffs, and error diagnostics.
 */
export function compactStaleToolOutputs(
  messages: readonly AgentLoopMessage[],
  config?: LongHorizonCompactionConfig,
): LongHorizonCompactionResult {
  const resolved = resolveLongHorizonCompactionConfig(config);
  const tokensBefore = estimateMessagesTokens(messages);
  const original = cloneMessages(messages);

  if (!resolved.enabled) {
    return {
      messages: original,
      compacted: false,
      compactedToolOutputs: 0,
      compactedCharsSaved: 0,
      prefixPreserved: true,
      tokensBefore,
      tokensAfter: tokensBefore,
      reason: "disabled",
    };
  }

  const gate = shouldTriggerLongHorizonCompaction(messages, resolved);
  if (!gate.trigger) {
    return {
      messages: original,
      compacted: false,
      compactedToolOutputs: 0,
      compactedCharsSaved: 0,
      prefixPreserved: true,
      tokensBefore,
      tokensAfter: tokensBefore,
      reason: gate.reason,
    };
  }

  const working = cloneMessages(messages);
  const turns = segmentTurnsAfterPrefix(working);
  const keep = Math.max(0, resolved.keepRecentTurns);
  const recentTurns = keep === 0 ? [] : turns.slice(-keep);
  const recentIndices = new Set(recentTurns.flat());

  let compactedToolOutputs = 0;
  let compactedCharsSaved = 0;

  for (let index = LONG_HORIZON_IMMUTABLE_PREFIX; index < working.length; index += 1) {
    if (recentIndices.has(index)) continue;
    const message = working[index]!;
    if (message.role !== "tool") continue;

    const call = findToolCall(working, message.toolCallId, index);
    const toolName = call?.name ?? "tool";
    if (
      !shouldCompactToolResult({
        toolName,
        content: message.content,
        ...(message.isError ? { isError: true } : {}),
        minCharsToCompact: resolved.minCharsToCompact,
      })
    ) {
      continue;
    }

    const stub = buildStaleToolOutputStub({
      toolName,
      args: call?.arguments ?? {},
      content: message.content,
    });
    const saved = Math.max(0, message.content.length - stub.length);
    working[index] = {
      role: "tool",
      toolCallId: message.toolCallId,
      content: stub,
      ...(message.isError ? { isError: true } : {}),
    };
    compactedToolOutputs += 1;
    compactedCharsSaved += saved;
  }

  // Enforce immutable prefix byte-identity.
  if (
    original.length >= LONG_HORIZON_IMMUTABLE_PREFIX &&
    working.length >= LONG_HORIZON_IMMUTABLE_PREFIX
  ) {
    if (
      !messagesEqual(original[0]!, working[0]!) ||
      !messagesEqual(original[1]!, working[1]!)
    ) {
      return {
        messages: original,
        compacted: false,
        compactedToolOutputs: 0,
        compactedCharsSaved: 0,
        prefixPreserved: false,
        tokensBefore,
        tokensAfter: tokensBefore,
        reason: "refused: immutable prefix would mutate",
      };
    }
  }

  // Recent turns must remain verbatim.
  for (const index of recentIndices) {
    if (!messagesEqual(original[index]!, working[index]!)) {
      return {
        messages: original,
        compacted: false,
        compactedToolOutputs: 0,
        compactedCharsSaved: 0,
        prefixPreserved: true,
        tokensBefore,
        tokensAfter: tokensBefore,
        reason: "refused: recent turn would mutate",
      };
    }
  }

  const tokensAfter = estimateMessagesTokens(working);
  const compacted = compactedToolOutputs > 0;

  return {
    messages: working,
    compacted,
    compactedToolOutputs,
    compactedCharsSaved,
    prefixPreserved: true,
    tokensBefore,
    tokensAfter,
    reason: compacted
      ? `V27 long-horizon stubs=${compactedToolOutputs} savedChars=${compactedCharsSaved} (${gate.reason})`
      : `V27 long-horizon no-op (${gate.reason})`,
  };
}

/**
 * Loop-engine helper: apply long-horizon compaction when enabled.
 */
export function maybeCompactLongHorizonContext(input: {
  messages: readonly AgentLoopMessage[];
  enabled?: boolean;
  config?: LongHorizonCompactionConfig;
}): LongHorizonCompactionResult {
  if (input.enabled === false) {
    const tokens = estimateMessagesTokens(input.messages);
    return {
      messages: cloneMessages(input.messages),
      compacted: false,
      compactedToolOutputs: 0,
      compactedCharsSaved: 0,
      prefixPreserved: true,
      tokensBefore: tokens,
      tokensAfter: tokens,
      reason: "disabled",
    };
  }
  return compactStaleToolOutputs(input.messages, {
    ...input.config,
    enabled: true,
  });
}

/** Alias matching the deliverable name. */
export const ContextCompactor = {
  compact: compactStaleToolOutputs,
  maybeCompact: maybeCompactLongHorizonContext,
  resolveConfig: resolveLongHorizonCompactionConfig,
  estimateTokens: estimateMessagesTokens,
  buildStub: buildStaleToolOutputStub,
  shouldTrigger: shouldTriggerLongHorizonCompaction,
  segmentTurns: segmentTurnsAfterPrefix,
};

export type ContextCompactor = typeof ContextCompactor;
