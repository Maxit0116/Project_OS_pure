/**
 * Milestone X6-D — Structured Engine Handoff Packet.
 *
 * Serializable packet so AgentToolLoop can hand a stuck / escalated coding
 * task to a native CLI runtime adapter (Claude Code / Codex CLI / ACP) without
 * leaking secrets or blowing the prompt-cache budget.
 *
 * `lastFailureDigest` is strictly capped at ≤300 tokens (chars/4 heuristic).
 * Never includes raw API keys — every free-form string is secret-redacted.
 */

import type {
  CodingEngineId,
  CodingRuntimeRunInput,
  WorktreeBinding,
} from "./types.js";
import {
  ACP_RUNTIME_ID,
  BUILTIN_TOOL_LOOP_RUNTIME_ID,
  CLAUDE_CODE_RUNTIME_ID,
  CODEX_RUNTIME_ID,
} from "./types.js";

export const ENGINE_HANDOFF_PACKET_SCHEMA_VERSION = 1 as const;

/** Hard cap for {@link EngineHandoffPacket.lastFailureDigest}. */
export const ENGINE_HANDOFF_DIGEST_MAX_TOKENS = 300;

/** Native CLI targets that consume a handoff packet. */
export const ENGINE_HANDOFF_TARGETS = [
  "claude-code",
  "codex-cli",
  "acp",
] as const;
export type EngineHandoffTarget = (typeof ENGINE_HANDOFF_TARGETS)[number];

/**
 * Clean, JSON-serializable handoff surface. All string fields are already
 * secret-redacted by {@link buildEngineHandoffPacket}.
 */
export interface EngineHandoffPacket {
  schemaVersion: typeof ENGINE_HANDOFF_PACKET_SCHEMA_VERSION;
  workspaceDir: string;
  branchOrRef: string;
  taskPrompt: string;
  protectedPaths: string[];
  gitDiffStat: string;
  changedPaths: string[];
  failingTestCommand: string;
  /** Strictly capped ≤ {@link ENGINE_HANDOFF_DIGEST_MAX_TOKENS} tokens. */
  lastFailureDigest: string;
  targetEngine: EngineHandoffTarget;
  createdAtMs: number;
}

export interface BuildEngineHandoffPacketInput {
  workspaceDir: string;
  branchOrRef?: string;
  taskPrompt: string;
  protectedPaths?: readonly string[];
  gitDiffStat?: string;
  changedPaths?: readonly string[];
  failingTestCommand?: string;
  lastFailureDigest?: string;
  targetEngine: EngineHandoffTarget;
  /** Extra known secret values to scrub (e.g. session API keys). */
  knownSecrets?: readonly string[];
  /** Clock injection for deterministic tests. */
  nowMs?: number;
  /** Override digest token cap (default 300). */
  digestMaxTokens?: number;
}

export interface EngineHandoffConsumeOptions {
  signal?: AbortSignal;
  sessionId?: string;
  resumeSessionId?: string;
  timeoutMs?: number;
  env?: NodeJS.ProcessEnv;
  /** Optional worktree metadata override (defaults from packet). */
  worktree?: Partial<WorktreeBinding>;
}

export interface EngineHandoffConsumeResult {
  /** Ready-to-run coding-runtime input for Claude Code / Codex / ACP. */
  runInput: CodingRuntimeRunInput;
  /** Prompt prefix embedding the structured packet (secrets already redacted). */
  promptPrefix: string;
  /** Coding engine id matching the packet target. */
  engineId: CodingEngineId;
  packet: EngineHandoffPacket;
}

// ---------------------------------------------------------------------------
// Token estimate + secret redaction
// ---------------------------------------------------------------------------

/** Prompt-cache friendly token estimate (matches harness chars/4 convention). */
export function estimateHandoffTokens(text: string): number {
  if (!text) return 0;
  return Math.max(1, Math.ceil(text.length / 4));
}

/**
 * Explicit secret-redaction guard for handoff packet fields.
 * Never leaves raw API keys / Bearer tokens / password assignments intact.
 */
export function redactHandoffSecrets(
  text: string,
  knownSecrets: readonly string[] = [],
): string {
  let out = typeof text === "string" ? text : String(text ?? "");
  for (const secret of knownSecrets) {
    if (typeof secret !== "string" || secret.length < 4) continue;
    // Split/join avoids RegExp metachar injection from arbitrary secrets.
    out = out.split(secret).join("***REDACTED***");
  }
  return out
    .replace(
      /(Authorization["']?\s*[:=]\s*["']?Bearer\s+)(\S+)/giu,
      "$1***REDACTED***",
    )
    .replace(
      /\b(Bearer\s+)([A-Za-z0-9._\-+=/]{8,})/giu,
      "$1***REDACTED***",
    )
    .replace(
      /((?:api[_-]?key|token|secret|password|passwd|credential|auth|OPENAI_API_KEY|ANTHROPIC_API_KEY|DEEPSEEK_API_KEY|CURSOR_API_KEY|GROK_BUILD_API_KEY)[_a-z0-9]*\s*[:=]\s*["']?)([^\s"',}]+)/giu,
      "$1***REDACTED***",
    )
    .replace(
      /\b(?:sk|rk|ghp|glpat|xox[baprs])-[A-Za-z0-9]{8,}\b/gu,
      "***REDACTED***",
    );
}

/**
 * Cap free-form text to a token budget. Truncates on a character boundary
 * derived from the chars/4 heuristic and appends an ellipsis marker.
 */
export function capHandoffDigestToTokens(
  text: string,
  maxTokens: number = ENGINE_HANDOFF_DIGEST_MAX_TOKENS,
): string {
  const cap =
    typeof maxTokens === "number" && Number.isFinite(maxTokens) && maxTokens > 0
      ? Math.floor(maxTokens)
      : ENGINE_HANDOFF_DIGEST_MAX_TOKENS;
  const trimmed = text.replace(/\r\n/gu, "\n").trim();
  if (!trimmed) return "";
  if (estimateHandoffTokens(trimmed) <= cap) return trimmed;
  const maxChars = Math.max(1, cap * 4 - 1);
  return `${trimmed.slice(0, maxChars).trimEnd()}…`;
}

function sanitizePathList(
  paths: readonly string[] | undefined,
  knownSecrets: readonly string[],
): string[] {
  if (!paths || paths.length === 0) return [];
  const out: string[] = [];
  const seen = new Set<string>();
  for (const raw of paths) {
    if (typeof raw !== "string") continue;
    const cleaned = redactHandoffSecrets(raw.trim(), knownSecrets);
    if (!cleaned || seen.has(cleaned)) continue;
    seen.add(cleaned);
    out.push(cleaned);
  }
  return out;
}

function isHandoffTarget(value: string): value is EngineHandoffTarget {
  return (ENGINE_HANDOFF_TARGETS as readonly string[]).includes(value);
}

/** Map packet target → CodingEngineId for adapter selection. */
export function handoffTargetToCodingEngineId(
  target: EngineHandoffTarget,
): CodingEngineId {
  if (target === "codex-cli") return CODEX_RUNTIME_ID;
  if (target === "acp") return ACP_RUNTIME_ID;
  return CLAUDE_CODE_RUNTIME_ID;
}

/** Inverse helper for callers holding a CodingEngineId. */
export function codingEngineIdToHandoffTarget(
  engine: CodingEngineId | string,
): EngineHandoffTarget | undefined {
  if (engine === CLAUDE_CODE_RUNTIME_ID || engine === "claude-code") {
    return "claude-code";
  }
  if (engine === CODEX_RUNTIME_ID || engine === "codex-cli" || engine === "codex") {
    return "codex-cli";
  }
  if (engine === ACP_RUNTIME_ID || engine === "acp") {
    return "acp";
  }
  // builtin-tool-loop is the *source* of a handoff, not a target.
  if (engine === BUILTIN_TOOL_LOOP_RUNTIME_ID) return undefined;
  return undefined;
}

/**
 * Build a clean, serializable {@link EngineHandoffPacket}. Every free-form
 * string is secret-redacted; `lastFailureDigest` is capped ≤300 tokens.
 */
export function buildEngineHandoffPacket(
  input: BuildEngineHandoffPacketInput,
): EngineHandoffPacket {
  if (!isHandoffTarget(input.targetEngine)) {
    throw new Error(
      `buildEngineHandoffPacket: unsupported targetEngine "${String(input.targetEngine)}"`,
    );
  }
  const workspaceDir =
    typeof input.workspaceDir === "string" ? input.workspaceDir.trim() : "";
  if (!workspaceDir) {
    throw new Error("buildEngineHandoffPacket: workspaceDir is required");
  }
  const taskPromptRaw =
    typeof input.taskPrompt === "string" ? input.taskPrompt : "";
  if (!taskPromptRaw.trim()) {
    throw new Error("buildEngineHandoffPacket: taskPrompt is required");
  }

  const knownSecrets = input.knownSecrets ?? [];
  const digestMax =
    typeof input.digestMaxTokens === "number" &&
    Number.isFinite(input.digestMaxTokens) &&
    input.digestMaxTokens > 0
      ? Math.floor(input.digestMaxTokens)
      : ENGINE_HANDOFF_DIGEST_MAX_TOKENS;

  const createdAtMs =
    typeof input.nowMs === "number" && Number.isFinite(input.nowMs)
      ? Math.floor(input.nowMs)
      : Date.now();

  const digestRaw =
    typeof input.lastFailureDigest === "string" ? input.lastFailureDigest : "";
  const digest = capHandoffDigestToTokens(
    redactHandoffSecrets(digestRaw, knownSecrets),
    digestMax,
  );

  return {
    schemaVersion: ENGINE_HANDOFF_PACKET_SCHEMA_VERSION,
    workspaceDir: redactHandoffSecrets(workspaceDir, knownSecrets),
    branchOrRef: redactHandoffSecrets(
      (input.branchOrRef ?? "HEAD").trim() || "HEAD",
      knownSecrets,
    ),
    taskPrompt: redactHandoffSecrets(taskPromptRaw.trim(), knownSecrets),
    protectedPaths: sanitizePathList(input.protectedPaths, knownSecrets),
    gitDiffStat: redactHandoffSecrets(
      (input.gitDiffStat ?? "").trim(),
      knownSecrets,
    ),
    changedPaths: sanitizePathList(input.changedPaths, knownSecrets),
    failingTestCommand: redactHandoffSecrets(
      (input.failingTestCommand ?? "").trim(),
      knownSecrets,
    ),
    lastFailureDigest: digest,
    targetEngine: input.targetEngine,
    createdAtMs,
  };
}

/** JSON serialize — packet fields are already redacted. */
export function serializeEngineHandoffPacket(
  packet: EngineHandoffPacket,
): string {
  return JSON.stringify(packet);
}

/** Parse + re-redact a packet from JSON (fail-closed on malformed input). */
export function parseEngineHandoffPacket(
  raw: string,
  knownSecrets: readonly string[] = [],
): EngineHandoffPacket | undefined {
  if (typeof raw !== "string" || !raw.trim()) return undefined;
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw) as unknown;
  } catch {
    return undefined;
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    return undefined;
  }
  const row = parsed as Record<string, unknown>;
  if (row.schemaVersion !== ENGINE_HANDOFF_PACKET_SCHEMA_VERSION) {
    return undefined;
  }
  if (typeof row.workspaceDir !== "string" || !row.workspaceDir.trim()) {
    return undefined;
  }
  if (typeof row.taskPrompt !== "string" || !row.taskPrompt.trim()) {
    return undefined;
  }
  if (typeof row.targetEngine !== "string" || !isHandoffTarget(row.targetEngine)) {
    return undefined;
  }
  try {
    return buildEngineHandoffPacket({
      workspaceDir: row.workspaceDir,
      branchOrRef: typeof row.branchOrRef === "string" ? row.branchOrRef : "HEAD",
      taskPrompt: row.taskPrompt,
      protectedPaths: Array.isArray(row.protectedPaths)
        ? row.protectedPaths.map((p) => String(p))
        : [],
      gitDiffStat: typeof row.gitDiffStat === "string" ? row.gitDiffStat : "",
      changedPaths: Array.isArray(row.changedPaths)
        ? row.changedPaths.map((p) => String(p))
        : [],
      failingTestCommand:
        typeof row.failingTestCommand === "string"
          ? row.failingTestCommand
          : "",
      lastFailureDigest:
        typeof row.lastFailureDigest === "string" ? row.lastFailureDigest : "",
      targetEngine: row.targetEngine,
      knownSecrets,
      nowMs:
        typeof row.createdAtMs === "number" && Number.isFinite(row.createdAtMs)
          ? row.createdAtMs
          : undefined,
    });
  } catch {
    return undefined;
  }
}

/**
 * Format the packet as a prompt prefix the standby CLI adapter can prepend
 * to the original task objective.
 */
export function formatEngineHandoffPrompt(packet: EngineHandoffPacket): string {
  const lines = [
    "[engine-handoff-packet]",
    `schema: ${packet.schemaVersion}`,
    `target: ${packet.targetEngine}`,
    `workspace: ${packet.workspaceDir}`,
    `ref: ${packet.branchOrRef}`,
  ];
  if (packet.protectedPaths.length > 0) {
    lines.push(`protected: ${packet.protectedPaths.join(", ")}`);
  }
  if (packet.changedPaths.length > 0) {
    lines.push(`changed: ${packet.changedPaths.join(", ")}`);
  }
  if (packet.gitDiffStat.trim()) {
    lines.push(`diff-stat:\n${packet.gitDiffStat.trim()}`);
  }
  if (packet.failingTestCommand.trim()) {
    lines.push(`failing-test: ${packet.failingTestCommand.trim()}`);
  }
  if (packet.lastFailureDigest.trim()) {
    lines.push(`last-failure:\n${packet.lastFailureDigest.trim()}`);
  }
  lines.push("[end handoff — continue the original goal below]");
  lines.push(packet.taskPrompt);
  return lines.join("\n");
}

/**
 * Adapter consumer: convert a packet into a {@link CodingRuntimeRunInput}
 * ready for Claude Code / Codex CLI / ACP.
 */
export function consumeEngineHandoffPacket(
  packet: EngineHandoffPacket,
  options: EngineHandoffConsumeOptions = {},
): EngineHandoffConsumeResult {
  // Re-redact defensively in case a caller mutated the packet.
  const safe = buildEngineHandoffPacket({
    workspaceDir: packet.workspaceDir,
    branchOrRef: packet.branchOrRef,
    taskPrompt: packet.taskPrompt,
    protectedPaths: packet.protectedPaths,
    gitDiffStat: packet.gitDiffStat,
    changedPaths: packet.changedPaths,
    failingTestCommand: packet.failingTestCommand,
    lastFailureDigest: packet.lastFailureDigest,
    targetEngine: packet.targetEngine,
    nowMs: packet.createdAtMs,
  });

  const promptPrefix = formatEngineHandoffPrompt(safe);
  const worktree: WorktreeBinding = {
    cwd: safe.workspaceDir,
    branch: safe.branchOrRef,
    ...(options.worktree?.worktreePath
      ? { worktreePath: options.worktree.worktreePath }
      : {}),
    ...(options.worktree?.baseRef ? { baseRef: options.worktree.baseRef } : {}),
    ...(options.worktree?.isolated !== undefined
      ? { isolated: options.worktree.isolated }
      : { isolated: true }),
    ...(options.worktree?.cwd ? { cwd: options.worktree.cwd } : {}),
    ...(options.worktree?.branch ? { branch: options.worktree.branch } : {}),
  };

  const runInput: CodingRuntimeRunInput = {
    prompt: promptPrefix,
    worktree,
    ...(options.signal ? { signal: options.signal } : {}),
    ...(options.timeoutMs !== undefined ? { timeoutMs: options.timeoutMs } : {}),
    ...(options.env ? { env: options.env } : {}),
    ...(options.sessionId ? { sessionId: options.sessionId } : {}),
    ...(options.resumeSessionId
      ? { resumeSessionId: options.resumeSessionId }
      : {}),
  };

  return {
    runInput,
    promptPrefix,
    engineId: handoffTargetToCodingEngineId(safe.targetEngine),
    packet: safe,
  };
}

/**
 * Assert a packet (or its serialized form) contains no obvious secret
 * material. Returns the list of matched leak kinds (empty = clean).
 */
export function findLeakedSecretsInHandoff(
  packetOrJson: EngineHandoffPacket | string,
): string[] {
  const text =
    typeof packetOrJson === "string"
      ? packetOrJson
      : serializeEngineHandoffPacket(packetOrJson);
  const leaks: string[] = [];
  if (/\bBearer\s+(?!\*{3}REDACTED\*{3})[A-Za-z0-9._\-+=/]{8,}/u.test(text)) {
    leaks.push("bearer_token");
  }
  if (
    /(?:api[_-]?key|OPENAI_API_KEY|ANTHROPIC_API_KEY|DEEPSEEK_API_KEY|CURSOR_API_KEY)\s*[:=]\s*["']?(?!\*{3}REDACTED\*{3})[^\s"',*]{8,}/iu.test(
      text,
    )
  ) {
    leaks.push("api_key_assignment");
  }
  if (/\b(?:sk|rk|ghp|glpat)-[A-Za-z0-9]{8,}\b/u.test(text)) {
    leaks.push("provider_secret_prefix");
  }
  return leaks;
}
