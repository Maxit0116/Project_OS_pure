import { buildSanitizedCliEnv } from "./cli-env.js";
import { normalizeClaudeCodeEvent } from "./normalize.js";
import {
  CLAUDE_CODE_COMMAND,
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
  persistCompletedSession,
  resolvePersistedSessionId,
} from "./session-store.js";
import { StreamEventParser } from "./stream-event-parser.js";
import { buildCliTimeoutDiagnostics } from "./timeout-diagnostics.js";
import {
  CLAUDE_CODE_RUNTIME_ID,
  DEFAULT_PERMISSION_TIMEOUT_MS,
  resolveResumeSessionId,
  resolveWorktreeBinding,
  toCodingRunInput,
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

export const CLAUDE_CODE_DEFAULT_TIMEOUT_MS = 10 * 60 * 1_000;

export interface ClaudeCodeAdapterOptions {
  command?: string;
  which?: WhichImpl;
  spawnImpl?: SpawnImpl;
  defaultTimeoutMs?: number;
  /**
   * Claude `--permission-mode`. Default `acceptEdits` for headless Agent runs.
   * Use `default` / `plan` when wiring `onApprovalRequest` /
   * `onPermissionRequest`.
   */
  permissionMode?: "acceptEdits" | "bypassPermissions" | "default" | "plan";
  /**
   * Persist / auto-resume external session ids under
   * `.projectos/runtime-sessions.json`. Default true.
   */
  persistSessions?: boolean;
  /** Grace period between SIGTERM and SIGKILL for cancel/timeout. */
  killGraceMs?: number;
  /** Default permission-hook timeout (safe deny on expiry). */
  permissionTimeoutMs?: number;
}

/**
 * Headless Claude Code CLI adapter.
 *
 * Spawns `claude -p … --output-format stream-json --verbose` with an argv
 * array (no shell), parses NDJSON incrementally, extracts real `session_id`
 * for `--resume`, and tears down the POSIX process group on abort.
 */
export class ClaudeCodeAdapter implements RuntimeAdapter {
  readonly id = CLAUDE_CODE_RUNTIME_ID;
  readonly label = "Claude Code CLI";
  readonly command: string;
  private readonly which: WhichImpl;
  private readonly spawnImpl: SpawnImpl | undefined;
  private readonly defaultTimeoutMs: number;
  private readonly permissionMode: NonNullable<
    ClaudeCodeAdapterOptions["permissionMode"]
  >;
  private readonly persistSessions: boolean;
  private readonly killGraceMs: number | undefined;
  private readonly permissionTimeoutMs: number;

  constructor(options: ClaudeCodeAdapterOptions = {}) {
    this.command = options.command ?? CLAUDE_CODE_COMMAND;
    this.which = options.which ?? whichOnPath;
    this.spawnImpl = options.spawnImpl;
    this.defaultTimeoutMs =
      options.defaultTimeoutMs ?? CLAUDE_CODE_DEFAULT_TIMEOUT_MS;
    this.permissionMode = options.permissionMode ?? "acceptEdits";
    this.persistSessions = options.persistSessions !== false;
    this.killGraceMs = options.killGraceMs;
    this.permissionTimeoutMs =
      options.permissionTimeoutMs ?? DEFAULT_PERMISSION_TIMEOUT_MS;
  }

  /** Path C engine id (same as {@link id}). */
  get engineId(): typeof CLAUDE_CODE_RUNTIME_ID {
    return CLAUDE_CODE_RUNTIME_ID;
  }

  buildArgv(
    input: Pick<RuntimeRunInput, "prompt" | "cwd" | "sessionId" | "resumeSessionId">,
  ): string[] {
    const prompt = input.prompt.trim();
    if (!prompt) throw new Error("Claude Code prompt must be non-empty");
    const argv = [
      "-p",
      prompt,
      "--output-format",
      "stream-json",
      "--verbose",
      "--permission-mode",
      this.permissionMode,
      "--include-partial-messages",
    ];
    const resume = resolveResumeSessionId(input);
    if (resume) {
      argv.push("--resume", resume);
    }
    return argv;
  }

  async probe(): Promise<RuntimeProbeResult> {
    return probeCommand(this.id, this.command, this.which);
  }

  async run(input: RuntimeRunInput): Promise<RuntimeRunResult> {
    const probe = await this.probe();
    if (!probe.available) {
      const message =
        probe.detail ?? `Claude Code CLI '${this.command}' is unavailable`;
      const errorEvent: RuntimeStreamEvent = {
        type: "error",
        message,
        fatal: true,
      };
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

    // When resuming, keep the caller-provided (or durable-store) session id as
    // canonical — Claude may emit a fresh system.init tag that must not overwrite it.
    const worktree = resolveWorktreeBinding(input);
    const workspaceRoot = worktree.cwd;
    const requestedSessionId = resolveResumeSessionId(input);
    const canonicalSessionId = resolvePersistedSessionId({
      workspaceRoot,
      adapter: CLAUDE_CODE_RUNTIME_ID,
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
    const emit = (event: RuntimeStreamEvent): void => {
      events.push(event);
      input.onEvent?.(event);
    };
    if (canonicalSessionId) {
      emit({ type: "session_id", sessionId: canonicalSessionId });
    }
    const timeoutMs = input.timeoutMs ?? this.defaultTimeoutMs;
    const permissionTimeoutMs =
      input.permissionTimeoutMs ?? this.permissionTimeoutMs;

    const parser = new StreamEventParser({
      label: "Claude Code",
      normalize: normalizeClaudeCodeEvent,
    });
    const pendingApprovals: Promise<void>[] = [];
    const sessionAllow = new Set<string>();

    const handleApproval = (request: ApprovalRequest): void => {
      emit({
        type: "approval_request",
        requestId: request.requestId,
        toolName: request.toolName,
        ...(request.input !== undefined ? { input: request.input } : {}),
        ...(request.reason ? { reason: request.reason } : {}),
      });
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
        // Ignore per-invocation tags on --resume (Claude Code quirk).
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
      for (const event of parser.push(chunk)) ingestNormalized(event);
    };

    const processResult = await runCliProcess({
      command: probe.command,
      args,
      cwd: workspaceRoot,
      timeoutMs,
      env: buildSanitizedCliEnv({
        ...(input.env ? { overrides: input.env } : {}),
      }),
      ...(input.signal ? { signal: input.signal } : {}),
      ...(this.spawnImpl ? { spawnImpl: this.spawnImpl } : {}),
      ...(this.killGraceMs !== undefined
        ? { killGraceMs: this.killGraceMs }
        : {}),
      onStdout: ingest,
    });

    for (const event of parser.flush()) ingestNormalized(event);
    await Promise.all(pendingApprovals);

    let hangDiagnostics: RuntimeRunResult["hangDiagnostics"];
    if (processResult.spawnError) {
      const message = processResult.spawnError;
      if (!events.some((event) => event.type === "error")) {
        emit({ type: "error", message, fatal: true });
      }
    } else if (processResult.timedOut) {
      const timeout = buildCliTimeoutDiagnostics({
        label: "Claude Code CLI",
        command: probe.command,
        args,
        stdout: processResult.stdout,
        stderr: processResult.stderr,
        elapsedMs: timeoutMs,
      });
      hangDiagnostics = timeout.hangDiagnostics;
      emit({
        type: "error",
        message: timeout.message,
        fatal: true,
      });
    } else if (processResult.cancelled) {
      emit({
        type: "error",
        message: "Claude Code CLI was cancelled",
        fatal: true,
      });
    } else if (
      processResult.exitCode !== 0 &&
      processResult.exitCode !== null &&
      !events.some((event) => event.type === "error" && event.fatal)
    ) {
      const stderr = processResult.stderr.trim();
      emit({
        type: "error",
        message:
          stderr ||
          `Claude Code CLI exited with code ${processResult.exitCode}`,
        fatal: true,
      });
    }

    const metaSession =
      canonicalSessionId ??
      events.find((e) => e.type === "session_id")?.sessionId;

    ensureDoneEvent(events, emit, {
      exitCode: processResult.exitCode,
      ...(metaSession ? { sessionId: metaSession } : {}),
    });

    const result = buildRunResult({
      events,
      cancelled: processResult.cancelled,
      timedOut: processResult.timedOut,
      exitCode: processResult.exitCode,
      ...(processResult.spawnError
        ? { spawnError: processResult.spawnError }
        : {}),
      ...(hangDiagnostics ? { hangDiagnostics } : {}),
    });
    persistCompletedSession({
      workspaceRoot,
      adapter: CLAUDE_CODE_RUNTIME_ID,
      ...(result.sessionId !== undefined
        ? { sessionId: result.sessionId }
        : {}),
      ok: result.ok,
      cancelled: result.cancelled,
      timedOut: result.timedOut,
      persistSessions: this.persistSessions,
    });
    return result;
  }

  async resumeSession(
    sessionId: string,
    followUpPrompt: string,
    input: Omit<RuntimeRunInput, "prompt" | "sessionId">,
  ): Promise<RuntimeRunResult> {
    const sid = sessionId.trim();
    if (!sid) {
      throw new Error("Claude Code resume requires a non-empty sessionId");
    }
    return this.run({
      ...input,
      prompt: followUpPrompt,
      sessionId: sid,
      resumeSessionId: sid,
    });
  }

  /** Bridge to the Path C {@link CodingRuntimeSession} surface. */
  asCodingSession(): CodingRuntimeSession {
    return {
      engineId: CLAUDE_CODE_RUNTIME_ID,
      label: this.label,
      command: this.command,
      probe: () => this.probe(),
      run: (input: CodingRuntimeRunInput) =>
        this.run(toRuntimeRunInput(input)),
      resumeSession: (
        sessionId: string,
        followUpPrompt: string,
        input?: Omit<CodingRuntimeRunInput, "prompt" | "sessionId">,
      ) => {
        if (!input) {
          return Promise.reject(
            new Error("Claude Code resume requires worktree binding"),
          );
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

/** @deprecated Prefer {@link ClaudeCodeAdapter.asCodingSession}. */
export function asCodingRuntimeSession(
  adapter: ClaudeCodeAdapter,
): CodingRuntimeSession {
  return adapter.asCodingSession();
}

export { toCodingRunInput };
