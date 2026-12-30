/**
 * Unified external CLI runtime adapter contract (Claude Code CLI + Codex CLI).
 *
 * Adapters spawn a local binary with an argv array (never a shell string), stream
 * NDJSON events, and emit a Project OS–normalized event schema. The harness
 * executor slot wraps these adapters as `NodeExecutorAdapter`s for registry use.
 */

export const CLAUDE_CODE_RUNTIME_ID = "claude-code" as const;
export const CODEX_RUNTIME_ID = "codex" as const;

export type RuntimeProfileId =
  | typeof CLAUDE_CODE_RUNTIME_ID
  | typeof CODEX_RUNTIME_ID;

export type RuntimePreference = RuntimeProfileId | "auto";

export interface RuntimeUsage {
  inputTokens?: number;
  outputTokens?: number;
  durationMs?: number;
  totalCostUsd?: number;
}

export type RuntimeStreamEvent =
  | { type: "text_delta"; text: string }
  | { type: "reasoning_delta"; text: string }
  | {
      type: "tool_start";
      toolCallId: string;
      name: string;
      input?: unknown;
    }
  | {
      type: "tool_result";
      toolCallId: string;
      name?: string;
      output?: string;
      isError?: boolean;
    }
  | {
      type: "file_change";
      path: string;
      kind: "add" | "update" | "delete";
    }
  | {
      type: "done";
      result?: string;
      usage?: RuntimeUsage;
      exitCode?: number | null;
    }
  | {
      type: "error";
      message: string;
      /** When true the run should stop; transient notices stay false. */
      fatal?: boolean;
    };

export interface RuntimeProbeResult {
  id: RuntimeProfileId;
  available: boolean;
  command: string;
  version?: string;
  detail?: string;
}

export interface RuntimeRunInput {
  /** Absolute workspace directory; becomes the child process `cwd`. */
  cwd: string;
  /** User / task objective passed as a single argv element (no shell). */
  prompt: string;
  signal?: AbortSignal;
  /** Wall-clock limit; defaults are adapter-specific. */
  timeoutMs?: number;
  /** Extra environment variables merged over a scrubbed process env. */
  env?: NodeJS.ProcessEnv;
  onEvent?: (event: RuntimeStreamEvent) => void;
}

export interface RuntimeRunResult {
  ok: boolean;
  cancelled: boolean;
  timedOut: boolean;
  exitCode: number | null;
  resultText?: string;
  usage?: RuntimeUsage;
  events: RuntimeStreamEvent[];
  errorMessage?: string;
}

export interface RuntimeAdapter {
  readonly id: RuntimeProfileId;
  readonly label: string;
  readonly command: string;
  /** Build the argv array that would be spawned (no shell). */
  buildArgv(input: Pick<RuntimeRunInput, "prompt" | "cwd">): string[];
  probe(): Promise<RuntimeProbeResult>;
  run(input: RuntimeRunInput): Promise<RuntimeRunResult>;
}
