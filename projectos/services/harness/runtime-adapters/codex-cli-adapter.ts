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
import { normalizeCodexEvent } from "./normalize.js";
import {
  CODEX_COMMAND,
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
import { StreamEventParser } from "./stream-event-parser.js";
import { buildCliTimeoutDiagnostics } from "./timeout-diagnostics.js";
import { WorktreeBoundaryError } from "./worktree-boundary.js";
import {
  CODEX_RUNTIME_ID,
  DEFAULT_IDLE_STALL_TIMEOUT_MS,
  DEFAULT_PERMISSION_TIMEOUT_MS,
  resolveResumeSessionId,
  toRuntimeRunInput,
  type ApprovalRequest,
  type CodingRuntimeRunInput,
  type CodingRuntimeSession,
  type RuntimeAdapter,
  type RuntimeProbeResult,
  type RuntimeRunInput,
  type RuntimeRunResult,
  type RuntimeStreamEvent,
} from "./types.js";

export const CODEX_DEFAULT_TIMEOUT_MS = 10 * 60 * 1_000;

export interface CodexCliAdapterOptions {
  command?: string;
  which?: WhichImpl;
  spawnImpl?: SpawnImpl;
  defaultTimeoutMs?: number;
  /** Codex sandbox mode. Default: workspace-write (edits allowed, least privilege for Agent). */
  sandbox?: "read-only" | "workspace-write" | "danger-full-access";
  /**
   * When true, pass `--ephemeral` (no disk session; resume unavailable).
   * Default false so Path C can `--resume` via `thread_id`.
   */
  ephemeral?: boolean;
  /**
   * Persist / auto-resume external session ids under
   * `.projectos/runtime-sessions.json`. Default true (ignored when ephemeral).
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

/**
 * Headless Codex CLI adapter.
 *
 * Spawns `codex exec --json --sandbox workspace-write …` (or
 * `codex exec resume --json <thread_id> …`) with an argv array (no shell),
 * parses NDJSON incrementally, and emits normalized events including
 * `session_id` from `thread.started`.
 * X8-B adds idle-stall watchdog, worktree boundary checks, and disconnect resume.
 */
export class CodexCliAdapter implements RuntimeAdapter {
  readonly id = CODEX_RUNTIME_ID;
  readonly label = "Codex CLI";
  readonly command: string;
  private readonly which: WhichImpl;
  private readonly spawnImpl: SpawnImpl | undefined;
  private readonly defaultTimeoutMs: number;
  private readonly sandbox: "read-only" | "workspace-write" | "danger-full-access";
  private readonly ephemeral: boolean;
  private readonly persistSessions: boolean;
  private readonly killGraceMs: number | undefined;
  private readonly permissionTimeoutMs: number;
  private readonly defaultIdleStallTimeoutMs: number;
  private readonly defaultMaxDisconnectRetries: number | undefined;

  constructor(options: CodexCliAdapterOptions = {}) {
    this.command = options.command ?? CODEX_COMMAND;
    this.which = options.which ?? whichOnPath;
    this.spawnImpl = options.spawnImpl;
    this.defaultTimeoutMs = options.defaultTimeoutMs ?? CODEX_DEFAULT_TIMEOUT_MS;
    this.sandbox = options.sandbox ?? "workspace-write";
    this.ephemeral = options.ephemeral ?? false;
    this.persistSessions =
      options.ephemeral === true ? false : options.persistSessions !== false;
    this.killGraceMs = options.killGraceMs;
    this.permissionTimeoutMs =
      options.permissionTimeoutMs ?? DEFAULT_PERMISSION_TIMEOUT_MS;
    this.defaultIdleStallTimeoutMs =
      options.defaultIdleStallTimeoutMs ?? DEFAULT_IDLE_STALL_TIMEOUT_MS;
    this.defaultMaxDisconnectRetries = options.defaultMaxDisconnectRetries;
  }

  get engineId(): typeof CODEX_RUNTIME_ID {
    return CODEX_RUNTIME_ID;
  }

  buildArgv(
    input: Pick<RuntimeRunInput, "prompt" | "cwd" | "sessionId" | "resumeSessionId">,
  ): string[] {
    const prompt = input.prompt.trim();
    if (!prompt) throw new Error("Codex prompt must be non-empty");
    const sessionId = resolveResumeSessionId(input);
    if (sessionId) {
      // `codex exec resume --json <thread_id> <prompt>`
      return ["exec", "resume", "--json", sessionId, prompt];
    }
    const argv = ["exec", "--json", "--sandbox", this.sandbox];
    if (this.ephemeral) argv.push("--ephemeral");
    argv.push(prompt);
    return argv;
  }

  async probe(): Promise<RuntimeProbeResult> {
    return probeCommand(this.id, this.command, this.which);
  }

  async run(input: RuntimeRunInput): Promise<RuntimeRunResult> {
    let prepared;
    try {
      prepared = prepareNativeCliRun(input, {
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

    const maxDisconnectRetries = this.ephemeral
      ? 0
      : prepared.maxDisconnectRetries;

    return runNativeCliWithRecovery({
      runInput: {
        ...input,
        cwd: prepared.worktree.cwd,
        worktree: prepared.worktree,
        workspaceRoot: prepared.workspaceRoot,
      },
      workspaceRoot: prepared.workspaceRoot,
      adapter: CODEX_RUNTIME_ID,
      persistSessions: this.persistSessions,
      maxDisconnectRetries,
      ...(input.onEvent ? { onEvent: input.onEvent } : {}),
      runOnce: (attemptInput) => this.runOnce(attemptInput, prepared),
    });
  }

  private async runOnce(
    input: RuntimeRunInput,
    prepared: ReturnType<typeof prepareNativeCliRun>,
  ): Promise<RuntimeRunResult> {
    const probe = await this.probe();
    if (!probe.available) {
      const message = probe.detail ?? `Codex CLI '${this.command}' is unavailable`;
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

    const workspaceRoot = prepared.worktree.cwd;
    const requestedSessionId = resolveResumeSessionId(input);
    const canonicalSessionId = resolvePersistedSessionId({
      workspaceRoot,
      adapter: CODEX_RUNTIME_ID,
      ...(requestedSessionId !== undefined
        ? { sessionId: requestedSessionId }
        : {}),
      persistSessions: this.persistSessions,
    });
    const args = this.buildArgv({
      prompt: input.prompt,
      cwd: workspaceRoot,
      ...(canonicalSessionId ? { sessionId: canonicalSessionId } : {}),
    });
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
    if (canonicalSessionId) {
      emit({ type: "session_id", sessionId: canonicalSessionId });
    }
    const timeoutMs = input.timeoutMs ?? this.defaultTimeoutMs;
    const permissionTimeoutMs =
      input.permissionTimeoutMs ?? this.permissionTimeoutMs;

    const parser = new StreamEventParser({
      label: "Codex",
      normalize: normalizeCodexEvent,
    });
    const pendingApprovals: Promise<void>[] = [];
    const sessionAllow = new Set<string>();

    const handleApproval = (request: ApprovalRequest): void => {
      const escapeMessage = denyEscapingPermissionInput(
        prepared.workspaceRoot,
        request.input,
      );
      emit({
        type: "approval_request",
        requestId: request.requestId,
        toolName: request.toolName,
        ...(request.input !== undefined ? { input: request.input } : {}),
        ...(request.reason ? { reason: request.reason } : {}),
      });
      if (escapeMessage) {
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
      pendingApprovals.push(
        (async () => {
          if (sessionAllow.has(request.toolName)) return;
          const decision = await resolveApproval(request, {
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
          if (decision === "deny") {
            emit({
              type: "error",
              message: `Approval denied for ${request.toolName}`,
              fatal: true,
            });
          }
        })(),
      );
    };

    const ingestNormalized = (event: RuntimeStreamEvent): void => {
      if (event.type === "session_id" && canonicalSessionId) {
        return;
      }
      if (event.type === "approval_request") {
        handleApproval({
          requestId: event.requestId,
          toolName: event.toolName,
          ...(event.input !== undefined ? { input: event.input } : {}),
          ...(event.reason ? { reason: event.reason } : {}),
        });
        return;
      }
      emit(event);
    };

    const ingest = (chunk: string): void => {
      emitIoChunk(emit, "stdout", chunk, prepared.emitIoChunks);
      for (const event of parser.push(chunk)) ingestNormalized(event);
    };

    const processResult = await runCliProcess({
      command: probe.command,
      args,
      cwd: workspaceRoot,
      timeoutMs,
      idleStallTimeoutMs: prepared.idleStallTimeoutMs,
      heartbeatIntervalMs: prepared.heartbeatIntervalMs,
      onHeartbeat: (event) => emit(event),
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
    });

    for (const event of parser.flush()) ingestNormalized(event);
    await Promise.all(pendingApprovals);

    let hangDiagnostics: RuntimeRunResult["hangDiagnostics"];
    if (processResult.spawnError) {
      const message = processResult.spawnError;
      if (!events.some((event) => event.type === "error")) {
        emit({ type: "error", message, fatal: true });
      }
    } else if (processResult.stalled) {
      const idleMs = processResult.stallIdleMs ?? prepared.idleStallTimeoutMs;
      const message = stallErrorMessage("Codex CLI", idleMs);
      hangDiagnostics = buildCliTimeoutDiagnostics({
        label: "Codex CLI",
        command: probe.command,
        args,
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
        label: "Codex CLI",
        command: probe.command,
        args,
        stdout: processResult.stdout,
        stderr: processResult.stderr,
        elapsedMs: timeoutMs,
      });
      hangDiagnostics = timeout.hangDiagnostics;
      emit({ type: "error", message: timeout.message, fatal: true });
    } else if (processResult.cancelled) {
      emit({ type: "error", message: "Codex CLI was cancelled", fatal: true });
    } else if (
      processResult.exitCode !== 0 &&
      processResult.exitCode !== null &&
      !events.some((event) => event.type === "error" && event.fatal)
    ) {
      const stderr = processResult.stderr.trim();
      emit({
        type: "error",
        message: stderr || `Codex CLI exited with code ${processResult.exitCode}`,
        fatal: true,
      });
    }

    // Prefer the last agent_message text as the result summary when present.
    const textParts = events
      .filter(
        (event): event is Extract<RuntimeStreamEvent, { type: "text_delta" }> =>
          event.type === "text_delta",
      )
      .map((event) => event.text);
    const resultText =
      textParts.length > 0 ? textParts[textParts.length - 1] : undefined;

    const metaSession =
      canonicalSessionId ??
      events.find((e) => e.type === "session_id")?.sessionId;

    mutations.flush();
    ensureDoneEvent(events, emit, {
      exitCode: processResult.exitCode,
      ...(resultText !== undefined ? { resultText } : {}),
      ...(metaSession ? { sessionId: metaSession } : {}),
    });

    return buildRunResult({
      events,
      cancelled: processResult.cancelled,
      timedOut: processResult.timedOut,
      stalled: processResult.stalled,
      exitCode: processResult.exitCode,
      ...(resultText !== undefined ? { resultTextOverride: resultText } : {}),
      ...(processResult.spawnError ? { spawnError: processResult.spawnError } : {}),
      ...(hangDiagnostics ? { hangDiagnostics } : {}),
    });
  }

  async resumeSession(
    sessionId: string,
    followUpPrompt: string,
    input: Omit<RuntimeRunInput, "prompt" | "sessionId">,
  ): Promise<RuntimeRunResult> {
    const sid = sessionId.trim();
    if (!sid) throw new Error("Codex resume requires a non-empty sessionId");
    if (this.ephemeral) {
      throw new Error("Codex ephemeral sessions cannot be resumed");
    }
    return this.run({
      ...input,
      prompt: followUpPrompt,
      sessionId: sid,
      resumeSessionId: sid,
    });
  }

  asCodingSession(): CodingRuntimeSession {
    return {
      engineId: CODEX_RUNTIME_ID,
      label: this.label,
      command: this.command,
      probe: () => this.probe(),
      run: (input: CodingRuntimeRunInput) => this.run(toRuntimeRunInput(input)),
      resumeSession: (
        sessionId: string,
        followUpPrompt: string,
        input?: Omit<CodingRuntimeRunInput, "prompt" | "sessionId">,
      ) => {
        if (!input) {
          return Promise.reject(new Error("Codex resume requires worktree binding"));
        }
        return this.resumeSession(
          sessionId,
          followUpPrompt,
          toRuntimeRunInput({ ...input, prompt: followUpPrompt }),
        );
      },
    };
  }
}

/** Alias matching Path C V10-3 naming (`CodexAdapter`). */
export { CodexCliAdapter as CodexAdapter };
