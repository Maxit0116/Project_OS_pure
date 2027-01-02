import { buildSanitizedCliEnv } from "./cli-env.js";
import {
  boundaryErrorResult,
  createMutationSummaryTracker,
  denyEscapingPermissionInput,
  emitIoChunk,
  prepareNativeCliRun,
  runNativeCliWithRecovery,
  stallErrorMessage,
} from "./native-cli-helpers.js";
import { NdjsonStreamParser } from "./ndjson.js";
import { normalizeAcpEvent } from "./normalize.js";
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
import { resolvePersistedSessionId } from "./session-store.js";
import { extractFinalResultText } from "./stream-event-parser.js";
import { buildCliTimeoutDiagnostics } from "./timeout-diagnostics.js";
import { WorktreeBoundaryError } from "./worktree-boundary.js";
import {
  ACP_RUNTIME_ID,
  DEFAULT_IDLE_STALL_TIMEOUT_MS,
  DEFAULT_PERMISSION_TIMEOUT_MS,
  resolveResumeSessionId,
  toRuntimeRunInput,
  type ApprovalDecision,
  type ApprovalRequest,
  type CodingRuntimeRunInput,
  type CodingRuntimeSession,
  type RuntimeProbeResult,
  type RuntimeRunResult,
  type RuntimeStreamEvent,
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
  /**
   * Persist / auto-resume external session ids under
   * `.projectos/runtime-sessions.json`. Default true.
   */
  persistSessions?: boolean;
  /** Grace period between SIGTERM and SIGKILL for cancel/timeout. */
  killGraceMs?: number;
  /** Default permission-hook timeout (safe deny on expiry). */
  permissionTimeoutMs?: number;
  /** Default idle-stall watchdog (0 disables). */
  defaultIdleStallTimeoutMs?: number;
  /** Default bounded disconnect retries. */
  defaultMaxDisconnectRetries?: number;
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
 * X8-B adds idle-stall watchdog, worktree boundary checks, and disconnect resume.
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
  private readonly persistSessions: boolean;
  private readonly killGraceMs: number | undefined;
  private readonly permissionTimeoutMs: number;
  private readonly defaultIdleStallTimeoutMs: number;
  private readonly defaultMaxDisconnectRetries: number | undefined;
  private nextId = 1;

  constructor(options: AcpJsonRpcAdapterOptions = {}) {
    this.command = options.command ?? ACP_DEFAULT_COMMAND;
    this.extraArgs = options.args ?? [];
    this.which = options.which ?? whichOnPath;
    this.spawnImpl = options.spawnImpl;
    this.defaultTimeoutMs = options.defaultTimeoutMs ?? ACP_DEFAULT_TIMEOUT_MS;
    this.clientName = options.clientName ?? "project-os";
    this.clientVersion = options.clientVersion ?? "0.0.0";
    this.persistSessions = options.persistSessions !== false;
    this.killGraceMs = options.killGraceMs;
    this.permissionTimeoutMs =
      options.permissionTimeoutMs ?? DEFAULT_PERMISSION_TIMEOUT_MS;
    this.defaultIdleStallTimeoutMs =
      options.defaultIdleStallTimeoutMs ?? DEFAULT_IDLE_STALL_TIMEOUT_MS;
    this.defaultMaxDisconnectRetries = options.defaultMaxDisconnectRetries;
  }

  async probe(): Promise<RuntimeProbeResult> {
    return probeCommand(ACP_RUNTIME_ID, this.command, this.which);
  }

  async run(input: CodingRuntimeRunInput): Promise<RuntimeRunResult> {
    let prepared;
    try {
      prepared = prepareNativeCliRun(toRuntimeRunInput(input), {
        defaultIdleStallTimeoutMs: this.defaultIdleStallTimeoutMs,
        ...(this.defaultMaxDisconnectRetries !== undefined
          ? { defaultMaxDisconnectRetries: this.defaultMaxDisconnectRetries }
          : {}),
      });
    } catch (error) {
      if (error instanceof WorktreeBoundaryError) {
        return boundaryErrorResult(error, input.onEvent);
      }
      throw error;
    }

    return runNativeCliWithRecovery({
      runInput: toRuntimeRunInput({
        ...input,
        worktree: prepared.worktree,
        workspaceRoot: prepared.workspaceRoot,
      }),
      workspaceRoot: prepared.workspaceRoot,
      adapter: ACP_RUNTIME_ID,
      persistSessions: this.persistSessions,
      maxDisconnectRetries: prepared.maxDisconnectRetries,
      ...(input.onEvent ? { onEvent: input.onEvent } : {}),
      runOnce: (attemptInput) =>
        this.executeOnce(
          {
            prompt: attemptInput.prompt,
            worktree: prepared.worktree,
            workspaceRoot: prepared.workspaceRoot,
            ...(attemptInput.signal ? { signal: attemptInput.signal } : {}),
            ...(attemptInput.timeoutMs !== undefined
              ? { timeoutMs: attemptInput.timeoutMs }
              : {}),
            ...(attemptInput.env ? { env: attemptInput.env } : {}),
            ...(attemptInput.sessionId
              ? { sessionId: attemptInput.sessionId }
              : {}),
            ...(attemptInput.resumeSessionId
              ? { resumeSessionId: attemptInput.resumeSessionId }
              : {}),
            ...(attemptInput.onEvent ? { onEvent: attemptInput.onEvent } : {}),
            ...(attemptInput.onApprovalRequest
              ? { onApprovalRequest: attemptInput.onApprovalRequest }
              : {}),
            ...(attemptInput.onPermissionRequest
              ? { onPermissionRequest: attemptInput.onPermissionRequest }
              : {}),
            ...(attemptInput.permissionTimeoutMs !== undefined
              ? { permissionTimeoutMs: attemptInput.permissionTimeoutMs }
              : {}),
            ...(attemptInput.idleStallTimeoutMs !== undefined
              ? { idleStallTimeoutMs: attemptInput.idleStallTimeoutMs }
              : {}),
            ...(attemptInput.heartbeatIntervalMs !== undefined
              ? { heartbeatIntervalMs: attemptInput.heartbeatIntervalMs }
              : {}),
            ...(attemptInput.emitIoChunks !== undefined
              ? { emitIoChunks: attemptInput.emitIoChunks }
              : {}),
            ...(attemptInput.maxDisconnectRetries !== undefined
              ? { maxDisconnectRetries: attemptInput.maxDisconnectRetries }
              : {}),
          },
          prepared,
        ),
    });
  }

  async resumeSession(
    sessionId: string,
    followUpPrompt: string,
    input?: Omit<CodingRuntimeRunInput, "prompt" | "sessionId">,
  ): Promise<RuntimeRunResult> {
    const sid = sessionId.trim();
    if (!sid) throw new Error("ACP resume requires a non-empty sessionId");
    if (!input) throw new Error("ACP resume requires worktree binding");
    return this.run({
      ...input,
      prompt: followUpPrompt,
      sessionId: sid,
      resumeSessionId: sid,
    });
  }

  private async executeOnce(
    input: CodingRuntimeRunInput,
    prepared: ReturnType<typeof prepareNativeCliRun>,
  ): Promise<RuntimeRunResult> {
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
    const mutations = createMutationSummaryTracker((event) => {
      events.push(event);
      input.onEvent?.(event);
    });
    const emit = (event: RuntimeStreamEvent): void => {
      events.push(event);
      mutations.observe(event);
      input.onEvent?.(event);
    };

    const pending = new Map<
      number | string,
      { resolve: (value: unknown) => void; reject: (error: Error) => void }
    >();
    let writeStdin: ((chunk: string) => void) | undefined;
    let closeStdin: (() => void) | undefined;
    const workspaceRoot = prepared.worktree.cwd;
    const requestedSessionId = resolveResumeSessionId(input);
    let sessionId = resolvePersistedSessionId({
      workspaceRoot,
      adapter: ACP_RUNTIME_ID,
      ...(requestedSessionId !== undefined
        ? { sessionId: requestedSessionId }
        : {}),
      persistSessions: this.persistSessions,
    });
    let sawPromptResult = false;
    const sessionAllow = new Set<string>();
    const pendingPermissions: Promise<void>[] = [];
    const parser = new NdjsonStreamParser();
    const timeoutMs = input.timeoutMs ?? this.defaultTimeoutMs;
    const permissionTimeoutMs =
      input.permissionTimeoutMs ?? this.permissionTimeoutMs;
    const emitParseWarning = (line: string, error: string): void => {
      const preview = line.length > 160 ? `${line.slice(0, 160)}…` : line;
      emit({
        type: "error",
        message: `ACP: skipped malformed JSON-RPC line (${error}): ${preview}`,
        fatal: false,
      });
    };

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

      const escapeMessage = denyEscapingPermissionInput(
        prepared.workspaceRoot,
        request.input,
      );
      if (escapeMessage) {
        respond(id, { outcome: { outcome: "cancelled" } });
        emit({
          type: "error",
          message: `Approval denied for ${request.toolName}: ${escapeMessage}`,
          fatal: true,
        });
        emit({
          type: "diagnostic",
          message: escapeMessage,
          code: "path_escape",
          severity: "error",
        });
        return;
      }

      let decision: ApprovalDecision = "allow";
      if (sessionAllow.has(request.toolName)) {
        decision = "allow-session";
      } else {
        decision = await resolveApproval(request, {
          ...(input.onApprovalRequest
            ? { onApprovalRequest: input.onApprovalRequest }
            : {}),
          ...(input.onPermissionRequest
            ? { onPermissionRequest: input.onPermissionRequest }
            : {}),
          timeoutMs: permissionTimeoutMs,
        });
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
        for (const event of normalizeAcpEvent(message.params)) emit(event);
        return;
      }

      if (
        method === "session/request_permission" ||
        method === "request_permission"
      ) {
        pendingPermissions.push(
          handlePermissionRequest(message.id ?? null, message.params),
        );
        return;
      }

      if (method === "window/showMessage") {
        const params = asRecord(message.params);
        const text =
          asString(params?.message) ??
          asString(params?.text) ??
          "message";
        emit({ type: "progress", message: text, code: "window/showMessage" });
        return;
      }

      if (method === "$/progress" || method === " $/progress") {
        for (const event of normalizeAcpEvent({
          ...(asRecord(message.params) ?? {}),
          sessionUpdate: "progress",
        })) {
          emit(event);
        }
        return;
      }
    };

    const ingest = (chunk: string): void => {
      emitIoChunk(emit, "stdout", chunk, prepared.emitIoChunks);
      for (const raw of parser.push(chunk, (issue) =>
        emitParseWarning(issue.line, issue.error),
      )) {
        onMessage(raw);
      }
    };

    let handshakeError: string | undefined;
    const processResult = await runCliProcess({
      command: probe.command,
      args: [...this.extraArgs],
      cwd: workspaceRoot,
      timeoutMs,
      idleStallTimeoutMs: prepared.idleStallTimeoutMs,
      heartbeatIntervalMs: prepared.heartbeatIntervalMs,
      onHeartbeat: (event) => emit(event),
      pipeStdin: true,
      env: buildSanitizedCliEnv({
        ...(input.env ? { overrides: input.env } : {}),
      }),
      ...(input.signal ? { signal: input.signal } : {}),
      ...(this.spawnImpl ? { spawnImpl: this.spawnImpl } : {}),
      ...(this.killGraceMs !== undefined
        ? { killGraceMs: this.killGraceMs }
        : {}),
      onStdout: ingest,
      onStderr: (chunk) => {
        emitIoChunk(emit, "stderr", chunk, prepared.emitIoChunks);
      },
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
            // Settle mid-prompt permission hooks before closing stdin so deny
            // / allow responses are written and fatal errors are recorded.
            await Promise.all(pendingPermissions);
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

    for (const raw of parser.flush((issue) =>
      emitParseWarning(issue.line, issue.error),
    )) {
      onMessage(raw);
    }

    // Catch any late permission notifications that arrived after prompt.
    await Promise.all(pendingPermissions);

    // Reject any dangling JSON-RPC waiters so we never hang.
    for (const [id, waiter] of pending) {
      pending.delete(id);
      waiter.reject(new Error("ACP session closed before response"));
    }

    let hangDiagnostics: RuntimeRunResult["hangDiagnostics"];
    if (processResult.spawnError) {
      if (!events.some((event) => event.type === "error")) {
        emit({ type: "error", message: processResult.spawnError, fatal: true });
      }
    } else if (processResult.stalled) {
      const idleMs = processResult.stallIdleMs ?? prepared.idleStallTimeoutMs;
      const message = stallErrorMessage("ACP agent", idleMs);
      hangDiagnostics = buildCliTimeoutDiagnostics({
        label: "ACP agent",
        command: probe.command,
        args: this.extraArgs,
        stdout: processResult.stdout,
        stderr: processResult.stderr,
        elapsedMs: idleMs,
      }).hangDiagnostics;
      emit({ type: "error", message, fatal: true });
      emit({
        type: "diagnostic",
        message,
        code: "idle_stall",
        severity: "error",
      });
    } else if (processResult.timedOut) {
      const timeout = buildCliTimeoutDiagnostics({
        label: "ACP agent",
        command: probe.command,
        args: this.extraArgs,
        stdout: processResult.stdout,
        stderr: processResult.stderr,
        elapsedMs: timeoutMs,
      });
      hangDiagnostics = timeout.hangDiagnostics;
      emit({ type: "error", message: timeout.message, fatal: true });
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

    const resultText = extractFinalResultText(events);

    mutations.flush();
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
      stalled: processResult.stalled,
      exitCode: processResult.exitCode,
      ...(resultText !== undefined ? { resultTextOverride: resultText } : {}),
      ...(processResult.spawnError
        ? { spawnError: processResult.spawnError }
        : {}),
      ...(hangDiagnostics ? { hangDiagnostics } : {}),
    });
    // Never override a fatal stream error (e.g. permission deny).
    const hasFatalError = result.events.some(
      (event) => event.type === "error" && event.fatal,
    );
    const finalized =
      result.ok === false &&
      !hasFatalError &&
      sawPromptResult &&
      !handshakeError &&
      !processResult.cancelled &&
      !processResult.timedOut &&
      !processResult.stalled &&
      processResult.exitCode === 0
        ? { ...result, ok: true }
        : result;
    return finalized;
  }
}

/** Alias matching Path C V10-3 naming (`AcpAdapter`). */
export { AcpJsonRpcAdapter as AcpAdapter };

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
    resumeSessionId?: string;
    worktreePath?: string;
    onEvent?: (event: RuntimeStreamEvent) => void;
    onApprovalRequest?: (
      request: ApprovalRequest,
    ) => ApprovalDecision | Promise<ApprovalDecision>;
    onPermissionRequest?: CodingRuntimeRunInput["onPermissionRequest"];
    permissionTimeoutMs?: number;
  }) => Promise<RuntimeRunResult>;
  resumeSession: (
    sessionId: string,
    followUpPrompt: string,
    input: {
      cwd: string;
      signal?: AbortSignal;
      timeoutMs?: number;
      env?: NodeJS.ProcessEnv;
      worktreePath?: string;
      onEvent?: (event: RuntimeStreamEvent) => void;
      onApprovalRequest?: (
        request: ApprovalRequest,
      ) => ApprovalDecision | Promise<ApprovalDecision>;
      onPermissionRequest?: CodingRuntimeRunInput["onPermissionRequest"];
      permissionTimeoutMs?: number;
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
        worktree: {
          cwd: input.worktreePath?.trim() || input.cwd,
          ...(input.worktreePath
            ? { worktreePath: input.worktreePath, isolated: true }
            : {}),
        },
        ...(input.signal ? { signal: input.signal } : {}),
        ...(input.timeoutMs !== undefined ? { timeoutMs: input.timeoutMs } : {}),
        ...(input.env ? { env: input.env } : {}),
        ...(input.sessionId ? { sessionId: input.sessionId } : {}),
        ...(input.resumeSessionId
          ? { resumeSessionId: input.resumeSessionId }
          : {}),
        ...(input.onEvent ? { onEvent: input.onEvent } : {}),
        ...(input.onApprovalRequest
          ? { onApprovalRequest: input.onApprovalRequest }
          : {}),
        ...(input.onPermissionRequest
          ? { onPermissionRequest: input.onPermissionRequest }
          : {}),
        ...(input.permissionTimeoutMs !== undefined
          ? { permissionTimeoutMs: input.permissionTimeoutMs }
          : {}),
      }),
    resumeSession: (sessionId, followUpPrompt, input) =>
      adapter.resumeSession(sessionId, followUpPrompt, {
        worktree: {
          cwd: input.worktreePath?.trim() || input.cwd,
          ...(input.worktreePath
            ? { worktreePath: input.worktreePath, isolated: true }
            : {}),
        },
        ...(input.signal ? { signal: input.signal } : {}),
        ...(input.timeoutMs !== undefined ? { timeoutMs: input.timeoutMs } : {}),
        ...(input.env ? { env: input.env } : {}),
        ...(input.onEvent ? { onEvent: input.onEvent } : {}),
        ...(input.onApprovalRequest
          ? { onApprovalRequest: input.onApprovalRequest }
          : {}),
        ...(input.onPermissionRequest
          ? { onPermissionRequest: input.onPermissionRequest }
          : {}),
        ...(input.permissionTimeoutMs !== undefined
          ? { permissionTimeoutMs: input.permissionTimeoutMs }
          : {}),
      }),
  };
}
