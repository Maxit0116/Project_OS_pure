/**
 * Path C V10-4 — Watermark-Based Prefix-Preserving KV-Cache Micro-Compactor.
 *
 * Between high/low watermarks the message array is append-only so consecutive
 * turns reuse a stable prompt-cache prefix. Compaction only fires above the
 * high watermark and stops once tokens fall to the low watermark.
 *
 * Order of operations when compacting:
 *   1. Never mutate message[0] (system) or message[1] (initial user goal).
 *   2. Keep the most recent `keepRecentTurns` turns verbatim.
 *   3. Surgical tool-result stubs for oversized older tool payloads.
 *   4. Only if still above the low watermark, collapse oldest middle turns
 *      into a single `<earlier_progress_summary>` while preserving
 *      assistant(tool_calls) ↔ tool(tool_call_id) pairing.
 */

export type CompactorToolCall = {
  id: string;
  name: string;
  arguments: Record<string, unknown>;
};

export type CompactorMessage =
  | { role: "system"; content: string }
  | { role: "user"; content: string }
  | { role: "assistant"; content: string; toolCalls?: CompactorToolCall[] }
  | { role: "tool"; toolCallId: string; content: string; isError?: boolean };

export type ContextCompactorStrategy = "none" | "tool-stub" | "window-summary";

export interface ContextCompactorConfig {
  /** Model / session context window in tokens (default 128_000). */
  contextWindowTokens?: number;
  /** Fraction of the window that triggers compaction (default 0.65). */
  highWatermarkRatio?: number;
  /** Fraction of the window to compact down to (default 0.40). */
  lowWatermarkRatio?: number;
  /** Absolute high watermark; overrides ratio when set. */
  highWatermarkTokens?: number;
  /** Absolute low watermark; overrides ratio when set. */
  lowWatermarkTokens?: number;
  /** Keep this many most-recent turns verbatim (default 4). */
  keepRecentTurns?: number;
  /** Stub tool results larger than this many chars (default 1600). */
  maxToolResultChars?: number;
}

export interface ResolvedContextCompactorConfig {
  contextWindowTokens: number;
  highWatermarkTokens: number;
  lowWatermarkTokens: number;
  keepRecentTurns: number;
  maxToolResultChars: number;
}

export interface ContextCompactorResult {
  messages: CompactorMessage[];
  compacted: boolean;
  strategy: ContextCompactorStrategy;
  tokensBefore: number;
  tokensAfter: number;
  /** Leading messages byte-identical to the input (KV-cache prefix length). */
  prefixPreservedCount: number;
  stubsCreated: number;
}

export interface ToolPairingReport {
  ok: boolean;
  errors: string[];
  answeredCallIds: string[];
  orphanToolIds: string[];
  unansweredCallIds: string[];
}

export interface PrefixReuseMeasurement {
  preservedPrefixMessages: number;
  preservedPrefixTokens: number;
  totalTokens: number;
  reuseRatio: number;
}

export const DEFAULT_CONTEXT_COMPACTOR_CONFIG: ResolvedContextCompactorConfig = {
  contextWindowTokens: 128_000,
  highWatermarkTokens: Math.floor(128_000 * 0.65),
  lowWatermarkTokens: Math.floor(128_000 * 0.4),
  keepRecentTurns: 4,
  maxToolResultChars: 1_600,
};

const IMMUTABLE_PREFIX_COUNT = 2;

/** Rough tokens ≈ ceil(chars / 4), minimum 1 for non-empty strings. */
export function estimateTokensFromText(text: string): number {
  if (!text) return 0;
  return Math.max(1, Math.ceil(text.length / 4));
}

export function estimateMessageTokens(message: CompactorMessage): number {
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
  messages: readonly CompactorMessage[],
): number {
  return messages.reduce((sum, message) => sum + estimateMessageTokens(message), 0);
}

export function resolveContextCompactorConfig(
  partial?: ContextCompactorConfig,
): ResolvedContextCompactorConfig {
  const contextWindowTokens =
    partial?.contextWindowTokens ??
    DEFAULT_CONTEXT_COMPACTOR_CONFIG.contextWindowTokens;
  const highRatio = partial?.highWatermarkRatio ?? 0.65;
  const lowRatio = partial?.lowWatermarkRatio ?? 0.4;
  let highWatermarkTokens =
    partial?.highWatermarkTokens ?? Math.floor(contextWindowTokens * highRatio);
  let lowWatermarkTokens =
    partial?.lowWatermarkTokens ?? Math.floor(contextWindowTokens * lowRatio);
  if (lowWatermarkTokens > highWatermarkTokens) {
    lowWatermarkTokens = highWatermarkTokens;
  }
  return {
    contextWindowTokens,
    highWatermarkTokens,
    lowWatermarkTokens,
    keepRecentTurns:
      partial?.keepRecentTurns ??
      DEFAULT_CONTEXT_COMPACTOR_CONFIG.keepRecentTurns,
    maxToolResultChars:
      partial?.maxToolResultChars ??
      DEFAULT_CONTEXT_COMPACTOR_CONFIG.maxToolResultChars,
  };
}

function cloneMessage(message: CompactorMessage): CompactorMessage {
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

function cloneMessages(messages: readonly CompactorMessage[]): CompactorMessage[] {
  return messages.map(cloneMessage);
}

function messagesEqual(a: CompactorMessage, b: CompactorMessage): boolean {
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
        JSON.stringify(left[i]!.arguments) !== JSON.stringify(right[i]!.arguments)
      ) {
        return false;
      }
    }
  }
  return true;
}

export function countPreservedPrefix(
  before: readonly CompactorMessage[],
  after: readonly CompactorMessage[],
): number {
  const limit = Math.min(before.length, after.length);
  let count = 0;
  for (let i = 0; i < limit; i += 1) {
    if (!messagesEqual(before[i]!, after[i]!)) break;
    count += 1;
  }
  return count;
}

export function measurePrefixTokenReuse(
  previous: readonly CompactorMessage[],
  current: readonly CompactorMessage[],
): PrefixReuseMeasurement {
  const preservedPrefixMessages = countPreservedPrefix(previous, current);
  let preservedPrefixTokens = 0;
  for (let i = 0; i < preservedPrefixMessages; i += 1) {
    preservedPrefixTokens += estimateMessageTokens(previous[i]!);
  }
  const totalTokens = estimateMessagesTokens(current);
  return {
    preservedPrefixMessages,
    preservedPrefixTokens,
    totalTokens,
    reuseRatio: totalTokens === 0 ? 1 : preservedPrefixTokens / totalTokens,
  };
}

/**
 * Segment conversation turns after the immutable prefix.
 * A turn is either a lone user/system/assistant message, or an assistant
 * with tool_calls plus the immediately following matching tool results.
 */
export function segmentTurnsAfterPrefix(
  messages: readonly CompactorMessage[],
): number[][] {
  const turns: number[][] = [];
  let i = Math.min(IMMUTABLE_PREFIX_COUNT, messages.length);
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
      while (j < messages.length && messages[j]!.role === "tool" && pending.size > 0) {
        const toolMsg = messages[j] as Extract<CompactorMessage, { role: "tool" }>;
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

export function validateToolCallPairing(
  messages: readonly CompactorMessage[],
): ToolPairingReport {
  const errors: string[] = [];
  const openCalls = new Map<string, string>();
  const answeredCallIds: string[] = [];
  const orphanToolIds: string[] = [];
  const unansweredCallIds: string[] = [];

  for (let i = 0; i < messages.length; i += 1) {
    const message = messages[i]!;
    if (message.role === "assistant" && message.toolCalls) {
      // Unanswered calls from a previous assistant are illegal once a new
      // non-tool message appears; check before opening new ones.
      if (openCalls.size > 0) {
        for (const [id, name] of openCalls) {
          unansweredCallIds.push(id);
          errors.push(
            `unanswered tool_call ${id} (${name}) before message[${i}]`,
          );
        }
        openCalls.clear();
      }
      const seen = new Set<string>();
      for (const call of message.toolCalls) {
        if (seen.has(call.id)) {
          errors.push(`duplicate tool_call id ${call.id} on message[${i}]`);
          continue;
        }
        seen.add(call.id);
        openCalls.set(call.id, call.name);
      }
      continue;
    }
    if (message.role === "tool") {
      if (!openCalls.has(message.toolCallId)) {
        orphanToolIds.push(message.toolCallId);
        errors.push(
          `orphan tool result tool_call_id=${message.toolCallId} at message[${i}]`,
        );
        continue;
      }
      openCalls.delete(message.toolCallId);
      answeredCallIds.push(message.toolCallId);
      continue;
    }
    // user / system: pending tool calls must already be closed.
    if (openCalls.size > 0) {
      for (const [id, name] of openCalls) {
        unansweredCallIds.push(id);
        errors.push(
          `unanswered tool_call ${id} (${name}) before ${message.role} message[${i}]`,
        );
      }
      openCalls.clear();
    }
  }

  if (openCalls.size > 0) {
    for (const [id, name] of openCalls) {
      unansweredCallIds.push(id);
      errors.push(`unanswered tool_call ${id} (${name}) at end of transcript`);
    }
  }

  return {
    ok: errors.length === 0,
    errors,
    answeredCallIds,
    orphanToolIds,
    unansweredCallIds,
  };
}

function findToolCall(
  messages: readonly CompactorMessage[],
  toolCallId: string,
  beforeIndex: number,
): CompactorToolCall | undefined {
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

function clip(text: string, max: number): string {
  if (text.length <= max) return text;
  return `${text.slice(0, Math.max(0, max - 1))}…`;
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
  return undefined;
}

function topFilesFromGrep(content: string, limit = 3): string[] {
  const json = tryParseJson(content);
  const paths = new Map<string, number>();
  if (json) {
    const hits = json.hits ?? json.matches ?? json.files;
    if (Array.isArray(hits)) {
      for (const hit of hits) {
        if (typeof hit === "string") {
          paths.set(hit, (paths.get(hit) ?? 0) + 1);
        } else if (hit && typeof hit === "object") {
          const path = asString((hit as { path?: unknown }).path);
          if (path) paths.set(path, (paths.get(path) ?? 0) + 1);
        }
      }
    }
  }
  if (paths.size === 0) {
    for (const match of content.matchAll(
      /(?:^|\n)([A-Za-z0-9_./-]+\.[A-Za-z0-9]{1,12}):\d+/g,
    )) {
      const path = match[1]!;
      paths.set(path, (paths.get(path) ?? 0) + 1);
    }
  }
  return [...paths.entries()]
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    .slice(0, limit)
    .map(([path]) => path);
}

function countGrepMatches(content: string): number {
  const json = tryParseJson(content);
  if (json) {
    if (typeof json.matchCount === "number") return json.matchCount;
    if (typeof json.total === "number") return json.total;
    const hits = json.hits ?? json.matches;
    if (Array.isArray(hits)) return hits.length;
  }
  const lines = content.split("\n").filter((line) => /:\d+:/.test(line));
  return lines.length > 0 ? lines.length : Math.max(1, content.split("\n").length);
}

function bashTail(content: string, lines = 3): string {
  const json = tryParseJson(content);
  const raw =
    (json && asString(json.output)) ||
    (json && asString(json.stdout)) ||
    content;
  const parts = raw
    .split("\n")
    .map((line) => line.trimEnd())
    .filter((line) => line.length > 0);
  return parts.slice(-lines).map((line) => clip(line, 120)).join(" | ");
}

function bashExitCode(content: string): number | string {
  const json = tryParseJson(content);
  if (json) {
    const code = asNumber(json.exitCode);
    if (code !== undefined) return code;
    if (json.ok === true) return 0;
    if (json.ok === false) return 1;
  }
  return "?";
}

export function buildToolResultStub(input: {
  toolName: string;
  args: Record<string, unknown>;
  content: string;
}): string {
  const name = input.toolName;
  const chars = input.content.length;
  if (name === "read_file" || name === "read") {
    const path =
      asString(input.args.path) ??
      asString(tryParseJson(input.content)?.path) ??
      "unknown";
    const lines = extractLineRange(input.content) ?? "?";
    return `[compacted read_file path="${path}" lines=${lines} chars=${chars}; re-read if needed]`;
  }
  if (name === "grep" || name === "grep_search" || name === "glob" || name === "glob_files") {
    const pattern =
      asString(input.args.pattern) ??
      asString(input.args.query) ??
      asString(input.args.glob) ??
      "*";
    const matches = countGrepMatches(input.content);
    const top = topFilesFromGrep(input.content);
    const topPart =
      top.length > 0 ? `; top files: ${top.join(", ")}` : "";
    const label = name.startsWith("glob") ? "glob" : "grep";
    return `[compacted ${label} pattern="${clip(pattern, 80)}" matches=${matches}${topPart}]`;
  }
  if (name === "bash" || name === "run_shell" || name === "shell") {
    const cmd =
      asString(input.args.command) ??
      (Array.isArray(input.args.cmd)
        ? input.args.cmd.map(String).join(" ")
        : undefined) ??
      "unknown";
    const exit = bashExitCode(input.content);
    const tail = bashTail(input.content);
    return `[compacted bash cmd="${clip(cmd, 100)}" exit=${exit} chars=${chars}; tail: ${tail || "(empty)"}]`;
  }
  return `[compacted ${name} chars=${chars}; body omitted — re-invoke if needed]`;
}

function applyToolStubs(
  messages: CompactorMessage[],
  mutableIndices: ReadonlySet<number>,
  maxToolResultChars: number,
): number {
  let stubsCreated = 0;
  for (const index of [...mutableIndices].sort((a, b) => a - b)) {
    const message = messages[index]!;
    if (message.role !== "tool") continue;
    if (message.content.length <= maxToolResultChars) continue;
    if (message.content.startsWith("[compacted ")) continue;
    const call = findToolCall(messages, message.toolCallId, index);
    const stub = buildToolResultStub({
      toolName: call?.name ?? "tool",
      args: call?.arguments ?? {},
      content: message.content,
    });
    messages[index] = {
      role: "tool",
      toolCallId: message.toolCallId,
      content: stub,
      ...(message.isError ? { isError: true } : {}),
    };
    stubsCreated += 1;
  }
  return stubsCreated;
}

function collectFilesFromTurn(
  messages: readonly CompactorMessage[],
  indices: readonly number[],
): string[] {
  const files = new Set<string>();
  for (const index of indices) {
    const message = messages[index]!;
    if (message.role === "assistant" && message.toolCalls) {
      for (const call of message.toolCalls) {
        const path = asString(call.arguments.path);
        if (path) files.add(path);
      }
    }
    if (message.role === "tool") {
      for (const match of message.content.matchAll(
        /(?:path="([^"]+)"|(?:^|\n)([A-Za-z0-9_./-]+\.[A-Za-z0-9]{1,12}):\d+)/g,
      )) {
        const path = match[1] ?? match[2];
        if (path) files.add(path);
      }
    }
  }
  return [...files].sort();
}

function summarizeCollapsedTurns(
  messages: readonly CompactorMessage[],
  turnGroups: readonly number[][],
): string {
  const toolCounts = new Map<string, number>();
  const files = new Set<string>();
  let assistantNotes = 0;
  let firstTurn = Number.POSITIVE_INFINITY;
  let lastTurn = 0;

  for (let t = 0; t < turnGroups.length; t += 1) {
    const group = turnGroups[t]!;
    firstTurn = Math.min(firstTurn, t + 1);
    lastTurn = Math.max(lastTurn, t + 1);
    for (const path of collectFilesFromTurn(messages, group)) files.add(path);
    for (const index of group) {
      const message = messages[index]!;
      if (message.role === "assistant") {
        if (message.content.trim()) assistantNotes += 1;
        for (const call of message.toolCalls ?? []) {
          toolCounts.set(call.name, (toolCounts.get(call.name) ?? 0) + 1);
        }
      }
    }
  }

  const toolLine =
    [...toolCounts.entries()]
      .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
      .map(([name, count]) => `${name}×${count}`)
      .join(", ") || "(none)";
  const fileLine =
    [...files].slice(0, 12).join(", ") || "(none recorded)";

  return [
    "<earlier_progress_summary>",
    `turns=${firstTurn}-${lastTurn} (collapsed ${turnGroups.length} turns)`,
    `tools: ${toolLine}`,
    `files: ${fileLine}`,
    `assistant_notes: ${assistantNotes}`,
    "Pairing invariant: tool_calls folded with their tool results; re-read files if needed.",
    "</earlier_progress_summary>",
  ].join("\n");
}

function collapseOldestMiddleTurns(
  messages: CompactorMessage[],
  middleTurns: number[][],
  recentTurns: number[][],
  lowWatermarkTokens: number,
): { messages: CompactorMessage[]; collapsed: boolean } {
  if (middleTurns.length === 0) {
    return { messages, collapsed: false };
  }

  let collapseCount = 0;
  while (collapseCount < middleTurns.length) {
    collapseCount += 1;
    const toCollapse = middleTurns.slice(0, collapseCount);
    const remainingMiddle = middleTurns.slice(collapseCount);

    const prefix = messages.slice(0, IMMUTABLE_PREFIX_COUNT);
    const summary: CompactorMessage = {
      role: "user",
      content: summarizeCollapsedTurns(messages, toCollapse),
    };
    const rebuilt: CompactorMessage[] = [
      ...prefix.map(cloneMessage),
      summary,
      ...remainingMiddle.flatMap((group) =>
        group.map((index) => cloneMessage(messages[index]!)),
      ),
      ...recentTurns.flatMap((group) =>
        group.map((index) => cloneMessage(messages[index]!)),
      ),
    ];

    if (estimateMessagesTokens(rebuilt) <= lowWatermarkTokens) {
      return { messages: rebuilt, collapsed: true };
    }
    if (collapseCount === middleTurns.length) {
      return { messages: rebuilt, collapsed: true };
    }
  }

  return { messages, collapsed: false };
}

/**
 * Prefix-preserving watermark compaction entry point.
 */
export function compactContextMessages(
  messages: readonly CompactorMessage[],
  config?: ContextCompactorConfig,
): ContextCompactorResult {
  const resolved = resolveContextCompactorConfig(config);
  const tokensBefore = estimateMessagesTokens(messages);
  const original = cloneMessages(messages);

  if (tokensBefore <= resolved.highWatermarkTokens) {
    return {
      messages: original,
      compacted: false,
      strategy: "none",
      tokensBefore,
      tokensAfter: tokensBefore,
      prefixPreservedCount: original.length,
      stubsCreated: 0,
    };
  }

  const working = cloneMessages(messages);
  const turns = segmentTurnsAfterPrefix(working);
  const keep = Math.max(0, resolved.keepRecentTurns);
  const recentTurns = keep === 0 ? [] : turns.slice(-keep);
  const middleTurns = turns.slice(0, Math.max(0, turns.length - keep));

  const recentIndices = new Set(recentTurns.flat());
  const mutableIndices = new Set<number>();
  for (const group of middleTurns) {
    for (const index of group) {
      if (index >= IMMUTABLE_PREFIX_COUNT && !recentIndices.has(index)) {
        mutableIndices.add(index);
      }
    }
  }

  // Never touch the immutable KV-cache prefix.
  mutableIndices.delete(0);
  mutableIndices.delete(1);

  const stubsCreated = applyToolStubs(
    working,
    mutableIndices,
    resolved.maxToolResultChars,
  );

  let tokensAfter = estimateMessagesTokens(working);
  let strategy: ContextCompactorStrategy =
    stubsCreated > 0 ? "tool-stub" : "none";
  let resultMessages = working;

  if (tokensAfter > resolved.lowWatermarkTokens && middleTurns.length > 0) {
    // Re-segment against stubbed messages (indices still valid).
    const collapsed = collapseOldestMiddleTurns(
      working,
      middleTurns,
      recentTurns,
      resolved.lowWatermarkTokens,
    );
    if (collapsed.collapsed) {
      resultMessages = collapsed.messages;
      strategy = "window-summary";
      tokensAfter = estimateMessagesTokens(resultMessages);
    }
  }

  // Enforce pairing; if somehow broken, refuse the compaction and return original.
  const pairing = validateToolCallPairing(resultMessages);
  if (!pairing.ok) {
    return {
      messages: original,
      compacted: false,
      strategy: "none",
      tokensBefore,
      tokensAfter: tokensBefore,
      prefixPreservedCount: original.length,
      stubsCreated: 0,
    };
  }

  // Immutable prefix must remain byte-identical.
  if (
    original.length >= IMMUTABLE_PREFIX_COUNT &&
    resultMessages.length >= IMMUTABLE_PREFIX_COUNT
  ) {
    if (
      !messagesEqual(original[0]!, resultMessages[0]!) ||
      !messagesEqual(original[1]!, resultMessages[1]!)
    ) {
      return {
        messages: original,
        compacted: false,
        strategy: "none",
        tokensBefore,
        tokensAfter: tokensBefore,
        prefixPreservedCount: original.length,
        stubsCreated: 0,
      };
    }
  }

  const compacted = strategy !== "none" || stubsCreated > 0;
  // tool-stub with no size change still counts if stubs were created
  const effectiveStrategy: ContextCompactorStrategy = compacted
    ? strategy === "none"
      ? "tool-stub"
      : strategy
    : "none";

  return {
    messages: resultMessages,
    compacted,
    strategy: effectiveStrategy,
    tokensBefore,
    tokensAfter,
    prefixPreservedCount: countPreservedPrefix(original, resultMessages),
    stubsCreated,
  };
}

/**
 * Opt-in helper for AgentToolLoop / harness callers.
 * Returns the same messages when disabled or below the high watermark.
 */
export function maybeCompactContextMessages(input: {
  messages: readonly CompactorMessage[];
  enabled?: boolean;
  config?: ContextCompactorConfig;
}): ContextCompactorResult {
  if (input.enabled === false) {
    const tokens = estimateMessagesTokens(input.messages);
    return {
      messages: cloneMessages(input.messages),
      compacted: false,
      strategy: "none",
      tokensBefore: tokens,
      tokensAfter: tokens,
      prefixPreservedCount: input.messages.length,
      stubsCreated: 0,
    };
  }
  return compactContextMessages(input.messages, input.config);
}
