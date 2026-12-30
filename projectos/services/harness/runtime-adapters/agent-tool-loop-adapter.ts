import { randomUUID } from "node:crypto";

import {
  BUILTIN_TOOL_LOOP_RUNTIME_ID,
  type ApprovalDecision,
  type ApprovalRequest,
  type CodingRuntimeRunInput,
  type CodingRuntimeSession,
  type RuntimeProbeResult,
  type RuntimeRunResult,
  type RuntimeStreamEvent,
  type RuntimeUsage,
} from "./types.js";

/**
 * Minimal injectable surface so unit tests do not boot the full
 * AgentToolLoop / model gateway. Production wires `runAgentToolLoop`.
 */
export interface BuiltinToolLoopRunnerInput {
  prompt: string;
  cwd: string;
  signal?: AbortSignal;
  sessionId?: string;
  onEvent?: (event: RuntimeStreamEvent) => void;
  onApprovalRequest?: (
    request: ApprovalRequest,
  ) => ApprovalDecision | Promise<ApprovalDecision>;
}

export interface BuiltinToolLoopRunnerResult {
  ok: boolean;
  cancelled?: boolean;
  timedOut?: boolean;
  resultText?: string;
  usage?: RuntimeUsage;
  sessionId?: string;
  errorMessage?: string;
  /** Extra normalized events already emitted via onEvent may be omitted. */
  events?: RuntimeStreamEvent[];
}

export type BuiltinToolLoopRunner = (
  input: BuiltinToolLoopRunnerInput,
) => Promise<BuiltinToolLoopRunnerResult>;

export interface AgentToolLoopAdapterOptions {
  /**
   * Injected runner. Defaults to a deterministic stub that reports the
   * builtin engine as available but does not call a live model — production
   * must supply a real `runAgentToolLoop` bridge.
   */
  runner?: BuiltinToolLoopRunner;
  label?: string;
}

/**
 * Built-in Path A engine exposed through the same
 * {@link CodingRuntimeSession} contract as native CLI adapters.
 *
 * This keeps Dual-Engine Convergence symmetric: CodingEngineSelector can
 * fall back to `builtin-tool-loop` when no native CLI is healthy.
 */
export class AgentToolLoopAdapter implements CodingRuntimeSession {
  readonly engineId = BUILTIN_TOOL_LOOP_RUNTIME_ID;
  readonly label: string;
  readonly command = "builtin-tool-loop";
  private readonly runner: BuiltinToolLoopRunner;
  private readonly sessions = new Map<string, string[]>();

  constructor(options: AgentToolLoopAdapterOptions = {}) {
    this.label = options.label ?? "Built-in AgentToolLoop";
    this.runner = options.runner ?? defaultBuiltinRunner;
  }

  async probe(): Promise<RuntimeProbeResult> {
    return {
      id: BUILTIN_TOOL_LOOP_RUNTIME_ID,
      available: true,
      command: this.command,
      detail: "In-process AgentToolLoop (API / DeepSeek engine)",
    };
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
    if (!sid) {
      throw new Error("builtin-tool-loop resume requires a non-empty sessionId");
    }
    if (!input) {
      throw new Error("builtin-tool-loop resume requires worktree binding");
    }
    return this.execute({
      ...input,
      prompt: followUpPrompt,
      sessionId: sid,
    });
  }

  private async execute(
    input: CodingRuntimeRunInput,
  ): Promise<RuntimeRunResult> {
    const events: RuntimeStreamEvent[] = [];
    const emit = (event: RuntimeStreamEvent): void => {
      events.push(event);
      input.onEvent?.(event);
    };

    const sessionId = input.sessionId?.trim() || randomUUID();
    emit({ type: "session_id", sessionId });

    const history = this.sessions.get(sessionId) ?? [];
    history.push(input.prompt);
    this.sessions.set(sessionId, history);

    if (input.signal?.aborted) {
      emit({ type: "error", message: "builtin-tool-loop was cancelled", fatal: true });
      emit({ type: "done", exitCode: null, sessionId });
      return {
        ok: false,
        cancelled: true,
        timedOut: false,
        exitCode: null,
        events,
        sessionId,
        errorMessage: "builtin-tool-loop was cancelled",
      };
    }

    try {
      const result = await this.runner({
        prompt: input.prompt,
        cwd: input.worktree.cwd,
        sessionId,
        ...(input.signal ? { signal: input.signal } : {}),
        onEvent: emit,
        ...(input.onApprovalRequest
          ? { onApprovalRequest: input.onApprovalRequest }
          : {}),
      });

      if (result.events) {
        for (const event of result.events) {
          if (!events.includes(event)) events.push(event);
        }
      }

      if (result.usage) emit({ type: "usage", usage: result.usage });
      if (result.resultText) {
        emit({ type: "text_delta", text: result.resultText });
      }

      const cancelled = Boolean(result.cancelled || input.signal?.aborted);
      const timedOut = Boolean(result.timedOut);
      if (cancelled) {
        emit({
          type: "error",
          message: "builtin-tool-loop was cancelled",
          fatal: true,
        });
      } else if (timedOut) {
        emit({
          type: "error",
          message: "builtin-tool-loop timed out",
          fatal: true,
        });
      } else if (!result.ok) {
        emit({
          type: "error",
          message: result.errorMessage || "builtin-tool-loop failed",
          fatal: true,
        });
      }

      const finalSessionId = result.sessionId ?? sessionId;
      emit({
        type: "done",
        exitCode: result.ok && !cancelled && !timedOut ? 0 : 1,
        sessionId: finalSessionId,
        ...(result.resultText !== undefined
          ? { result: result.resultText }
          : {}),
        ...(result.usage !== undefined ? { usage: result.usage } : {}),
      });

      return {
        ok: Boolean(result.ok) && !cancelled && !timedOut,
        cancelled,
        timedOut,
        exitCode: result.ok && !cancelled && !timedOut ? 0 : 1,
        events,
        sessionId: finalSessionId,
        ...(result.resultText !== undefined
          ? { resultText: result.resultText }
          : {}),
        ...(result.usage !== undefined ? { usage: result.usage } : {}),
        ...(!result.ok || cancelled || timedOut
          ? {
              errorMessage:
                result.errorMessage ||
                (cancelled
                  ? "builtin-tool-loop was cancelled"
                  : timedOut
                    ? "builtin-tool-loop timed out"
                    : "builtin-tool-loop failed"),
            }
          : {}),
      };
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      const cancelled = Boolean(input.signal?.aborted);
      emit({ type: "error", message, fatal: true });
      emit({ type: "done", exitCode: 1, sessionId });
      return {
        ok: false,
        cancelled,
        timedOut: false,
        exitCode: 1,
        events,
        sessionId,
        errorMessage: message,
      };
    }
  }
}

async function defaultBuiltinRunner(
  input: BuiltinToolLoopRunnerInput,
): Promise<BuiltinToolLoopRunnerResult> {
  if (input.signal?.aborted) {
    return { ok: false, cancelled: true, errorMessage: "aborted" };
  }
  // Stub keeps CI green without a live model. Production replaces via options.runner.
  return {
    ok: true,
    resultText: `builtin-tool-loop stub completed: ${input.prompt.slice(0, 120)}`,
    ...(input.sessionId ? { sessionId: input.sessionId } : {}),
  };
}
