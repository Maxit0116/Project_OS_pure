import { NdjsonStreamParser } from "./ndjson.js";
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
  CLAUDE_CODE_RUNTIME_ID,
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
}

/**
 * Headless Claude Code CLI adapter.
 *
 * Spawns `claude -p … --output-format stream-json --verbose` with an argv
 * array (no shell), parses NDJSON incrementally, and emits normalized events.
 */
export class ClaudeCodeAdapter implements RuntimeAdapter {
  readonly id = CLAUDE_CODE_RUNTIME_ID;
  readonly label = "Claude Code CLI";
  readonly command: string;
  private readonly which: WhichImpl;
  private readonly spawnImpl: SpawnImpl | undefined;
  private readonly defaultTimeoutMs: number;

  constructor(options: ClaudeCodeAdapterOptions = {}) {
    this.command = options.command ?? CLAUDE_CODE_COMMAND;
    this.which = options.which ?? whichOnPath;
    this.spawnImpl = options.spawnImpl;
    this.defaultTimeoutMs = options.defaultTimeoutMs ?? CLAUDE_CODE_DEFAULT_TIMEOUT_MS;
  }

  buildArgv(input: Pick<RuntimeRunInput, "prompt" | "cwd">): string[] {
    const prompt = input.prompt.trim();
    if (!prompt) throw new Error("Claude Code prompt must be non-empty");
    // Safe headless flags: print mode + stream-json + accept file edits only.
    // Never interpolate the prompt into a shell string.
    return [
      "-p",
      prompt,
      "--output-format",
      "stream-json",
      "--verbose",
      "--permission-mode",
      "acceptEdits",
      "--include-partial-messages",
    ];
  }

  async probe(): Promise<RuntimeProbeResult> {
    return probeCommand(this.id, this.command, this.which);
  }

  async run(input: RuntimeRunInput): Promise<RuntimeRunResult> {
    const probe = await this.probe();
    if (!probe.available) {
      const message = probe.detail ?? `Claude Code CLI '${this.command}' is unavailable`;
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

    const args = this.buildArgv(input);
    const events: RuntimeStreamEvent[] = [];
    const emit = (event: RuntimeStreamEvent): void => {
      events.push(event);
      input.onEvent?.(event);
    };
    const parser = new NdjsonStreamParser();
    const ingest = (chunk: string): void => {
      for (const raw of parser.push(chunk)) {
        for (const event of normalizeClaudeCodeEvent(raw)) emit(event);
      }
    };

    const processResult = await runCliProcess({
      command: probe.command,
      args,
      cwd: input.cwd,
      signal: input.signal,
      timeoutMs: input.timeoutMs ?? this.defaultTimeoutMs,
      ...(input.env ? { env: { ...process.env, ...input.env } } : {}),
      ...(this.spawnImpl ? { spawnImpl: this.spawnImpl } : {}),
      onStdout: ingest,
    });

    for (const raw of parser.flush()) {
      for (const event of normalizeClaudeCodeEvent(raw)) emit(event);
    }

    if (processResult.spawnError) {
      const message = processResult.spawnError;
      if (!events.some((event) => event.type === "error")) {
        emit({ type: "error", message, fatal: true });
      }
    } else if (processResult.timedOut) {
      emit({ type: "error", message: "Claude Code CLI timed out", fatal: true });
    } else if (processResult.cancelled) {
      emit({ type: "error", message: "Claude Code CLI was cancelled", fatal: true });
    } else if (
      processResult.exitCode !== 0 &&
      processResult.exitCode !== null &&
      !events.some((event) => event.type === "error" && event.fatal)
    ) {
      const stderr = processResult.stderr.trim();
      emit({
        type: "error",
        message: stderr || `Claude Code CLI exited with code ${processResult.exitCode}`,
        fatal: true,
      });
    }

    if (!events.some((event) => event.type === "done")) {
      emit({
        type: "done",
        exitCode: processResult.exitCode,
      });
    } else {
      const done = events.find((event) => event.type === "done");
      if (done && done.type === "done" && done.exitCode === undefined) {
        done.exitCode = processResult.exitCode;
      }
    }

    const done = events.find((event) => event.type === "done");
    const fatal = events.find((event) => event.type === "error" && event.fatal);
    const resultText = done && done.type === "done" ? done.result : undefined;
    const usage = done && done.type === "done" ? done.usage : undefined;
    return {
      ok:
        !processResult.cancelled &&
        !processResult.timedOut &&
        !fatal &&
        processResult.exitCode === 0,
      cancelled: processResult.cancelled,
      timedOut: processResult.timedOut,
      exitCode: processResult.exitCode,
      ...(resultText !== undefined ? { resultText } : {}),
      ...(usage !== undefined ? { usage } : {}),
      events,
      ...(fatal && fatal.type === "error" ? { errorMessage: fatal.message } : {}),
    };
  }
}
