import { NdjsonStreamParser } from "./ndjson.js";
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
import {
  CODEX_RUNTIME_ID,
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
}

/**
 * Headless Codex CLI adapter.
 *
 * Spawns `codex exec --json --sandbox workspace-write …` (or
 * `codex exec resume --json <thread_id> …`) with an argv array (no shell),
 * parses NDJSON incrementally, and emits normalized events including
 * `session_id` from `thread.started`.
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

  constructor(options: CodexCliAdapterOptions = {}) {
    this.command = options.command ?? CODEX_COMMAND;
    this.which = options.which ?? whichOnPath;
    this.spawnImpl = options.spawnImpl;
    this.defaultTimeoutMs = options.defaultTimeoutMs ?? CODEX_DEFAULT_TIMEOUT_MS;
    this.sandbox = options.sandbox ?? "workspace-write";
    this.ephemeral = options.ephemeral ?? false;
  }

  get engineId(): typeof CODEX_RUNTIME_ID {
    return CODEX_RUNTIME_ID;
  }

  buildArgv(
    input: Pick<RuntimeRunInput, "prompt" | "cwd" | "sessionId">,
  ): string[] {
    const prompt = input.prompt.trim();
    if (!prompt) throw new Error("Codex prompt must be non-empty");
    const sessionId = input.sessionId?.trim();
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

    const canonicalSessionId = input.sessionId?.trim() || undefined;
    const args = this.buildArgv(input);
    const events: RuntimeStreamEvent[] = [];
    const emit = (event: RuntimeStreamEvent): void => {
      events.push(event);
      input.onEvent?.(event);
    };
    if (canonicalSessionId) {
      emit({ type: "session_id", sessionId: canonicalSessionId });
    }

    const parser = new NdjsonStreamParser();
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
          const decision = await resolveApproval(request, input.onApprovalRequest);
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

    const ingestNormalized = (raw: unknown): void => {
      for (const event of normalizeCodexEvent(raw)) {
        if (event.type === "session_id" && canonicalSessionId) {
          continue;
        }
        if (event.type === "approval_request") {
          handleApproval({
            requestId: event.requestId,
            toolName: event.toolName,
            ...(event.input !== undefined ? { input: event.input } : {}),
            ...(event.reason ? { reason: event.reason } : {}),
          });
          continue;
        }
        emit(event);
      }
    };

    const ingest = (chunk: string): void => {
      for (const raw of parser.push(chunk)) ingestNormalized(raw);
    };

    const processResult = await runCliProcess({
      command: probe.command,
      args,
      cwd: input.worktree?.cwd ?? input.cwd,
      timeoutMs: input.timeoutMs ?? this.defaultTimeoutMs,
      ...(input.signal ? { signal: input.signal } : {}),
      ...(input.env ? { env: { ...process.env, ...input.env } } : {}),
      ...(this.spawnImpl ? { spawnImpl: this.spawnImpl } : {}),
      onStdout: ingest,
    });

    for (const raw of parser.flush()) ingestNormalized(raw);
    await Promise.all(pendingApprovals);

    if (processResult.spawnError) {
      const message = processResult.spawnError;
      if (!events.some((event) => event.type === "error")) {
        emit({ type: "error", message, fatal: true });
      }
    } else if (processResult.timedOut) {
      emit({ type: "error", message: "Codex CLI timed out", fatal: true });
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
      .filter((event): event is Extract<RuntimeStreamEvent, { type: "text_delta" }> =>
        event.type === "text_delta")
      .map((event) => event.text);
    const resultText = textParts.length > 0 ? textParts[textParts.length - 1] : undefined;

    const metaSession =
      canonicalSessionId ??
      events.find((e) => e.type === "session_id")?.sessionId;

    ensureDoneEvent(events, emit, {
      exitCode: processResult.exitCode,
      ...(resultText !== undefined ? { resultText } : {}),
      ...(metaSession ? { sessionId: metaSession } : {}),
    });

    return buildRunResult({
      events,
      cancelled: processResult.cancelled,
      timedOut: processResult.timedOut,
      exitCode: processResult.exitCode,
      ...(resultText !== undefined ? { resultTextOverride: resultText } : {}),
      ...(processResult.spawnError ? { spawnError: processResult.spawnError } : {}),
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
