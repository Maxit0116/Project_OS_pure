import { NdjsonStreamParser } from "./ndjson.js";
import {
  ACP_DEFAULT_COMMAND,
  probeCommand,
  whichOnPath,
  type WhichImpl,
} from "./probe.js";
import {
  runCliProcess,
  type SpawnImpl,
} from "./process-runner.js";
import {
  buildRunResult,
  ensureDoneEvent,
  resolveApproval,
} from "./session-helpers.js";
import {
  ACP_RUNTIME_ID,
  type ApprovalDecision,
  type ApprovalRequest,
  type CodingRuntimeRunInput,
  type CodingRuntimeSession,
  type RuntimeProbeResult,
  type RuntimeRunResult,
  type RuntimeStreamEvent,
  type RuntimeUsage,
} from "./types.js";

export const ACP_DEFAULT_TIMEOUT_MS = 10 * 60 * 1_000;
export { ACP_DEFAULT_COMMAND };

export interface AcpJsonRpcAdapterOptions {
  /** Executable name or absolute path for an ACP-compliant coding CLI. */
  command?: string;
  /** Extra argv before the ACP stdio session (rarely needed). */
  args?: readonly string[];
  which?: WhichImpl;
  spawnImpl?: SpawnImpl;
  defaultTimeoutMs?: number;
  clientName?: string;
  clientVersion?: string;
}

type JsonRpcMessage = {
  jsonrpc?: string;
  id?: number | string | null;
  method?: string;
  params?: unknown;
  result?: unknown;
  error?: { code?: number; message?: string; data?: unknown };
};

function asRecord(value: unknown): Record<string, unknown> | undefined {
  return value !== null && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : undefined;
}

function asString(value: unknown): string | undefined {
  return typeof value === "string" ? value : undefined;
}

/**
 * Generic ACP (Agent Client Protocol) adapter: newline-delimited JSON-RPC 2.0
 * over stdio. Any ACP-compliant coding CLI (OpenCode, Gemini CLI ACP bridge,
 * etc.) can plug in without bespoke boilerplate.
 *
 * Lifecycle:
 * 1. `initialize` → `session/new` (or `session/load` when resuming)
 * 2. `session/prompt`
 * 3. Consume `session/update` / `session/request_permission` notifications
 * 4. Close stdin and wait for process exit (SIGTERM process-group on abort)
 */
export class AcpJsonRpcAdapter implements CodingRuntimeSession {
  readonly engineId = ACP_RUNTIME_ID;
  readonly label = "ACP JSON-RPC Agent";
  readonly command: string;
  private readonly extraArgs: readonly string[];
  private readonly which: WhichImpl;
  private readonly spawnImpl: SpawnImpl | undefined;
  private readonly defaultTimeoutMs: number;
  private readonly clientName: string;
  private readonly clientVersion: string;
  private nextId = 1;

  constructor(options: AcpJsonRpcAdapterOptions = {}) {
    this.command = options.command ?? ACP_DEFAULT_COMMAND;
    this.extraArgs = options.args ?? [];
    this.which = options.which ?? whichOnPath;
    this.spawnImpl = options.spawnImpl;
    this.defaultTimeoutMs = options.defaultTimeoutMs ?? ACP_DEFAULT_TIMEOUT_MS;
    this.clientName = options.clientName ?? "project-os";
    this.clientVersion = options.clientVersion ?? "0.0.0";
  }

  async probe(): Promise<RuntimeProbeResult> {
    return probeCommand(ACP_RUNTIME_ID, this.command, this.which);
  }

  async run(input: CodingRuntimeRunInput): Promise<RuntimeRunResult> {
    return this.execute(input);
  }

  async resumeSession(
    sessionId: string,
    followUpPrompt: string,
    input?: Omit<CodingRuntimeRunInput, "prompt" | "sessionId">,
  ): Promise<RuntimeRunResult> {
    const sid = sessionId.trim();
    if (!sid) throw new Error("ACP resume requires a non-empty sessionId");
    if (!input) throw new Error("ACP resume requires worktree binding");
    return this.execute({
      ...input,
      prompt: followUpPrompt,
      sessionId: sid,
    });
  }

  private async execute(input: CodingRuntimeRunInput): Promise<RuntimeRunResult> {
    const probe = await this.probe();
    if (!probe.available) {
      const message = probe.detail ?? `ACP agent '${this.command}' is unavailable`;
      const errorEvent: RuntimeStreamEvent = { type: "error", message, fatal: true };
      input.onEvent?.(errorEvent);
      return {
        ok: false,
        cancelled: false,
        timedOut: false,
        exitCode: null,
        events: [errorEvent],
        errorMessage: message,
      };
    }

    const events: RuntimeStreamEvent[] = [];
    const emit = (event: RuntimeStreamEvent): void => {
      events.push(event);
      input.onEvent?.(event);
    };

    const pending = new Map<
      number | string,
      { resolve: (value: unknown) => void; reject: (error: Error) => void }
    >();
    let writeStdin: ((chunk: string) => void) | undefined;
    let closeStdin: (() => void) | undefined;
    let sessionId = input.sessionId?.trim() || undefined;
    let sawPromptResult = false;
    const sessionAllow = new Set<string>();
    const parser = new NdjsonStreamParser();

    const send = (
      method: string,
      params?: unknown,
    ): Promise<unknown> => {
      const id = this.nextId++;
      const message = {
        jsonrpc: "2.0",
        id,
        method,
        ...(params !== undefined ? { params } : {}),
      };
      return new Promise((resolve, reject) => {
        pending.set(id, { resolve, reject });
        writeStdin?.(`${JSON.stringify(message)}\n`);
      });
    };

    const sendNotification = (method: string, params?: unknown): void => {
      const message = {
        jsonrpc: "2.0",
        method,
        ...(params !== undefined ? { params } : {}),
      };
      writeStdin?.(`${JSON.stringify(message)}\n`);
    };

    const respond = (id: number | string | null | undefined, result: unknown): void => {
      if (id === null || id === undefined) return;
      writeStdin?.(
        `${JSON.stringify({ jsonrpc: "2.0", id, result })}\n`,
      );
    };

    const mapUpdateToEvents = (params: unknown): RuntimeStreamEvent[] => {
      const record = asRecord(params);
      if (!record) return [];
      const update = asRecord(record.update) ?? record;
      const kind =
        asString(update.sessionUpdate) ??
        asString(update.session_update) ??
        asString(update.type) ??
        asString(record.sessionUpdate);
      const out: RuntimeStreamEvent[] = [];

      if (
        kind === "agent_message_chunk" ||
        kind === "agent_message" ||
        kind === "message_chunk"
      ) {
        const content = asRecord(update.content) ?? asRecord(record.content);
        const text =
          asString(content?.text) ??
          asString(update.text) ??
          asString(record.text);
        if (text) out.push({ type: "text_delta", text });
        return out;
      }

      if (kind === "agent_thought_chunk" || kind === "thought_chunk") {
        const content = asRecord(update.content) ?? asRecord(record.content);
        const text =
          asString(content?.text) ??
          asString(update.text) ??
          asString(record.text);
        if (text) out.push({ type: "reasoning_delta", text });
        return out;
      }

      if (kind === "tool_call" || kind === "tool_call_start") {
        const toolCallId =
          asString(update.toolCallId) ??
          asString(update.tool_call_id) ??
          asString(update.id) ??
          "tool";
        const name =
          asString(update.title) ??
          asString(update.toolName) ??
          asString(update.name) ??
          "tool";
        out.push({
          type: "tool_start",
          toolCallId,
          name,
          ...(update.rawInput !== undefined
            ? { input: update.rawInput }
            : update.input !== undefined
              ? { input: update.input }
              : {}),
        });
        return out;
      }

      if (kind === "tool_call_update" || kind === "tool_call_result") {
        const toolCallId =
          asString(update.toolCallId) ??
          asString(update.tool_call_id) ??
          asString(update.id) ??
          "tool";
        const status = asString(update.status);
        const isError = status === "failed" || status === "error";
        const content = Array.isArray(update.content)
          ? update.content
              .map((block) => asString(asRecord(block)?.text) ?? "")
              .filter(Boolean)
              .join("\n")
          : asString(update.content);
        out.push({
          type: "tool_result",
          toolCallId,
          ...(content ? { output: content } : {}),
          ...(isError ? { isError: true } : {}),
        });
        return out;
      }

      if (kind === "diff" || kind === "file_edit" || kind === "diff_preview") {
        const path =
          asString(update.path) ??
          asString(update.file) ??
          asString(record.path) ??
          "unknown";
        const diff = asString(update.diff) ?? asString(update.patch);
        out.push({
          type: "diff_preview",
          path,
          kind: "update",
          ...(diff ? { diff } : {}),
        });
        return out;
      }

      if (kind === "usage_update" || kind === "usage") {
        const usage = usageFromAcp(update.usage ?? update);
        if (usage) out.push({ type: "usage", usage });
        return out;
      }

      return out;
    };

    const handlePermissionRequest = async (
      id: number | string | null | undefined,
      params: unknown,
    ): Promise<void> => {
      const record = asRecord(params);
      const toolCall = asRecord(record?.toolCall) ?? asRecord(record?.tool_call);
      const permissionReason = asString(record?.reason);
      const request: ApprovalRequest = {
        requestId: String(
          asString(record?.requestId) ??
            asString(record?.id) ??
            id ??
            `acp_perm_${Date.now()}`,
        ),
        toolName:
          asString(toolCall?.title) ??
          asString(toolCall?.toolName) ??
          asString(record?.toolName) ??
          "tool",
        ...(toolCall?.rawInput !== undefined
          ? { input: toolCall.rawInput }
          : record?.input !== undefined
            ? { input: record.input }
            : {}),
        ...(permissionReason ? { reason: permissionReason } : {}),
      };
      emit({
        type: "approval_request",
        requestId: request.requestId,
        toolName: request.toolName,
        ...(request.input !== undefined ? { input: request.input } : {}),
        ...(request.reason ? { reason: request.reason } : {}),
      });

      let decision: ApprovalDecision = "allow";
      if (sessionAllow.has(request.toolName)) {
        decision = "allow-session";
      } else {
        decision = await resolveApproval(request, input.onApprovalRequest);
        if (decision === "allow-session") {
          sessionAllow.add(request.toolName);
        }
      }

      if (decision === "deny") {
        respond(id, { outcome: { outcome: "cancelled" } });
        emit({
          type: "error",
          message: `Approval denied for ${request.toolName}`,
          fatal: true,
        });
        return;
      }
      // ACP v2-ish: outcome.selectedOption / allow_once / allow_always
      const optionId =
        decision === "allow-session" ? "allow_always" : "allow_once";
      respond(id, {
        outcome: {
          outcome: "selected",
          optionId,
        },
      });
    };

    const onMessage = (raw: unknown): void => {
      const message = asRecord(raw) as JsonRpcMessage | undefined;
      if (!message) return;

      if (message.id !== undefined && message.id !== null && (message.result !== undefined || message.error)) {
        const waiter = pending.get(message.id);
        if (waiter) {
          pending.delete(message.id);
          if (message.error) {
            waiter.reject(
              new Error(
                asString(message.error.message) ||
                  `ACP JSON-RPC error ${message.error.code ?? "?"}`,
              ),
            );
          } else {
            waiter.resolve(message.result);
          }
        }
        return;
      }

      const method = asString(message.method);
      if (!method) return;

      if (
        method === "session/update" ||
        method === "session/updateNotification"
      ) {
        for (const event of mapUpdateToEvents(message.params)) emit(event);
        return;
      }

      if (
        method === "session/request_permission" ||
        method === "request_permission"
      ) {
        void handlePermissionRequest(message.id ?? null, message.params);
        return;
      }

      if (method === "window/showMessage" || method === " $/progress") {
        // Ignore informational notifications.
        return;
      }
    };

    const ingest = (chunk: string): void => {
      for (const raw of parser.push(chunk)) onMessage(raw);
    };

    let handshakeError: string | undefined;
    const processResult = await runCliProcess({
      command: probe.command,
      args: [...this.extraArgs],
      cwd: input.worktree.cwd,
      timeoutMs: input.timeoutMs ?? this.defaultTimeoutMs,
      pipeStdin: true,
      ...(input.signal ? { signal: input.signal } : {}),
      ...(input.env ? { env: { ...process.env, ...input.env } } : {}),
      ...(this.spawnImpl ? { spawnImpl: this.spawnImpl } : {}),
      onStdout: ingest,
      onSpawned: (handles) => {
        writeStdin = handles.writeStdin;
        closeStdin = handles.closeStdin;
        void (async () => {
          try {
            await send("initialize", {
              protocolVersion: 1,
              clientInfo: {
                name: this.clientName,
                version: this.clientVersion,
              },
              capabilities: {
                fs: { readTextFile: false, writeTextFile: false },
              },
            });
            sendNotification("initialized");

            if (sessionId) {
              emit({ type: "session_id", sessionId });
              try {
                await send("session/load", {
                  sessionId,
                  cwd: input.worktree.cwd,
                });
              } catch {
                // Some agents only support session/resume.
                await send("session/resume", {
                  sessionId,
                  cwd: input.worktree.cwd,
                });
              }
            } else {
              const created = asRecord(
                await send("session/new", {
                  cwd: input.worktree.cwd,
                  ...(input.worktree.worktreePath
                    ? {
                        mcpServers: [],
                        metadata: {
                          worktreePath: input.worktree.worktreePath,
                          branch: input.worktree.branch,
                          baseRef: input.worktree.baseRef,
                          isolated: input.worktree.isolated,
                        },
                      }
                    : {}),
                }),
              );
              sessionId =
                asString(created?.sessionId) ??
                asString(created?.session_id) ??
                undefined;
              if (sessionId) {
                emit({ type: "session_id", sessionId });
              }
            }

            const promptResult = await send("session/prompt", {
              sessionId,
              prompt: [
                {
                  type: "text",
                  text: input.prompt,
                },
              ],
            });
            sawPromptResult = true;
            const stopReason = asString(asRecord(promptResult)?.stopReason);
            if (stopReason && stopReason !== "end_turn" && stopReason !== "stop") {
              // Non-fatal notice; still emit done below.
            }
          } catch (error) {
            handshakeError =
              error instanceof Error ? error.message : String(error);
            emit({
              type: "error",
              message: handshakeError,
              fatal: true,
            });
          } finally {
            closeStdin?.();
          }
        })();
      },
    });

    for (const raw of parser.flush()) onMessage(raw);

    // Reject any dangling JSON-RPC waiters so we never hang.
    for (const [id, waiter] of pending) {
      pending.delete(id);
      waiter.reject(new Error("ACP session closed before response"));
    }

    if (processResult.spawnError) {
      if (!events.some((event) => event.type === "error")) {
        emit({ type: "error", message: processResult.spawnError, fatal: true });
      }
    } else if (processResult.timedOut) {
      emit({ type: "error", message: "ACP agent timed out", fatal: true });
    } else if (processResult.cancelled) {
      emit({ type: "error", message: "ACP agent was cancelled", fatal: true });
    } else if (
      processResult.exitCode !== 0 &&
      processResult.exitCode !== null &&
      !events.some((event) => event.type === "error" && event.fatal)
    ) {
      const stderr = processResult.stderr.trim();
      emit({
        type: "error",
        message: stderr || `ACP agent exited with code ${processResult.exitCode}`,
        fatal: true,
      });
    } else if (handshakeError && !events.some((e) => e.type === "error" && e.fatal)) {
      emit({ type: "error", message: handshakeError, fatal: true });
    }

    const textParts = events
      .filter((e): e is Extract<RuntimeStreamEvent, { type: "text_delta" }> =>
        e.type === "text_delta")
      .map((e) => e.text);
    const resultText =
      textParts.length > 0 ? textParts.join("") : undefined;

    ensureDoneEvent(events, emit, {
      exitCode: processResult.exitCode,
      ...(resultText !== undefined ? { resultText } : {}),
      ...(sessionId ? { sessionId } : {}),
    });

    // Treat a clean handshake + prompt result as success even when the agent
    // process stays alive briefly after stdin close (exit 0 expected).
    const result = buildRunResult({
      events,
      cancelled: processResult.cancelled,
      timedOut: processResult.timedOut,
      exitCode: processResult.exitCode,
      ...(resultText !== undefined ? { resultTextOverride: resultText } : {}),
      ...(processResult.spawnError
        ? { spawnError: processResult.spawnError }
        : {}),
    });
    if (
      result.ok === false &&
      sawPromptResult &&
      !handshakeError &&
      !processResult.cancelled &&
      !processResult.timedOut &&
      processResult.exitCode === 0
    ) {
      return { ...result, ok: true };
    }
    return result;
  }
}

function usageFromAcp(value: unknown): RuntimeUsage | undefined {
  const record = asRecord(value);
  if (!record) return undefined;
  const inputTokens =
    typeof record.inputTokens === "number"
      ? record.inputTokens
      : typeof record.input_tokens === "number"
        ? record.input_tokens
        : undefined;
  const outputTokens =
    typeof record.outputTokens === "number"
      ? record.outputTokens
      : typeof record.output_tokens === "number"
        ? record.output_tokens
        : undefined;
  if (inputTokens === undefined && outputTokens === undefined) return undefined;
  return {
    ...(inputTokens !== undefined ? { inputTokens } : {}),
    ...(outputTokens !== undefined ? { outputTokens } : {}),
  };
}

/** Optional RuntimeAdapter-shaped facade for registry registration. */
export function acpAsLegacyRuntimeFacade(adapter: AcpJsonRpcAdapter): {
  id: typeof ACP_RUNTIME_ID;
  label: string;
  command: string;
  buildArgv: (input: {
    prompt: string;
    cwd: string;
    sessionId?: string;
  }) => string[];
  probe: () => Promise<RuntimeProbeResult>;
  run: (input: {
    cwd: string;
    prompt: string;
    signal?: AbortSignal;
    timeoutMs?: number;
    env?: NodeJS.ProcessEnv;
    sessionId?: string;
    onEvent?: (event: RuntimeStreamEvent) => void;
    onApprovalRequest?: (
      request: ApprovalRequest,
    ) => ApprovalDecision | Promise<ApprovalDecision>;
  }) => Promise<RuntimeRunResult>;
  resumeSession: (
    sessionId: string,
    followUpPrompt: string,
    input: {
      cwd: string;
      signal?: AbortSignal;
      timeoutMs?: number;
      env?: NodeJS.ProcessEnv;
      onEvent?: (event: RuntimeStreamEvent) => void;
      onApprovalRequest?: (
        request: ApprovalRequest,
      ) => ApprovalDecision | Promise<ApprovalDecision>;
    },
  ) => Promise<RuntimeRunResult>;
} {
  return {
    id: ACP_RUNTIME_ID,
    label: adapter.label,
    command: adapter.command,
    buildArgv: () => [],
    probe: () => adapter.probe(),
    run: (input) =>
      adapter.run({
        prompt: input.prompt,
        worktree: { cwd: input.cwd },
        ...(input.signal ? { signal: input.signal } : {}),
        ...(input.timeoutMs !== undefined ? { timeoutMs: input.timeoutMs } : {}),
        ...(input.env ? { env: input.env } : {}),
        ...(input.sessionId ? { sessionId: input.sessionId } : {}),
        ...(input.onEvent ? { onEvent: input.onEvent } : {}),
        ...(input.onApprovalRequest
          ? { onApprovalRequest: input.onApprovalRequest }
          : {}),
      }),
    resumeSession: (sessionId, followUpPrompt, input) =>
      adapter.resumeSession(sessionId, followUpPrompt, {
        worktree: { cwd: input.cwd },
        ...(input.signal ? { signal: input.signal } : {}),
        ...(input.timeoutMs !== undefined ? { timeoutMs: input.timeoutMs } : {}),
        ...(input.env ? { env: input.env } : {}),
        ...(input.onEvent ? { onEvent: input.onEvent } : {}),
        ...(input.onApprovalRequest
          ? { onApprovalRequest: input.onApprovalRequest }
          : {}),
      }),
  };
}
