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
  CODEX_RUNTIME_ID,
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
}

/**
 * Headless Codex CLI adapter.
 *
 * Spawns `codex exec --json --sandbox workspace-write …` with an argv array
 * (no shell), parses NDJSON incrementally, and emits normalized events.
 */
export class CodexCliAdapter implements RuntimeAdapter {
  readonly id = CODEX_RUNTIME_ID;
  readonly label = "Codex CLI";
  readonly command: string;
  private readonly which: WhichImpl;
  private readonly spawnImpl: SpawnImpl | undefined;
  private readonly defaultTimeoutMs: number;
  private readonly sandbox: "read-only" | "workspace-write" | "danger-full-access";

  constructor(options: CodexCliAdapterOptions = {}) {
    this.command = options.command ?? CODEX_COMMAND;
    this.which = options.which ?? whichOnPath;
    this.spawnImpl = options.spawnImpl;
    this.defaultTimeoutMs = options.defaultTimeoutMs ?? CODEX_DEFAULT_TIMEOUT_MS;
    this.sandbox = options.sandbox ?? "workspace-write";
  }

  buildArgv(input: Pick<RuntimeRunInput, "prompt" | "cwd">): string[] {
    const prompt = input.prompt.trim();
    if (!prompt) throw new Error("Codex prompt must be non-empty");
    // Headless JSONL stream + least-privilege writable sandbox for Agent edits.
    return [
      "exec",
      "--json",
      "--sandbox",
      this.sandbox,
      "--ephemeral",
      prompt,
    ];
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

    const args = this.buildArgv(input);
    const events: RuntimeStreamEvent[] = [];
    const emit = (event: RuntimeStreamEvent): void => {
      events.push(event);
      input.onEvent?.(event);
    };
    const parser = new NdjsonStreamParser();
    const ingest = (chunk: string): void => {
      for (const raw of parser.push(chunk)) {
        for (const event of normalizeCodexEvent(raw)) emit(event);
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
      for (const event of normalizeCodexEvent(raw)) emit(event);
    }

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

    if (!events.some((event) => event.type === "done")) {
      emit({
        type: "done",
        exitCode: processResult.exitCode,
        ...(resultText !== undefined ? { result: resultText } : {}),
      });
    } else {
      const done = events.find((event) => event.type === "done");
      if (done && done.type === "done") {
        if (done.exitCode === undefined) done.exitCode = processResult.exitCode;
        if (done.result === undefined && resultText !== undefined) done.result = resultText;
      }
    }

    const done = events.find((event) => event.type === "done");
    const fatal = events.find((event) => event.type === "error" && event.fatal);
    const usage = done && done.type === "done" ? done.usage : undefined;
    const finalText = done && done.type === "done" ? done.result : resultText;
    return {
      ok:
        !processResult.cancelled &&
        !processResult.timedOut &&
        !fatal &&
        processResult.exitCode === 0,
      cancelled: processResult.cancelled,
      timedOut: processResult.timedOut,
      exitCode: processResult.exitCode,
      ...(finalText !== undefined ? { resultText: finalText } : {}),
      ...(usage !== undefined ? { usage } : {}),
      events,
      ...(fatal && fatal.type === "error" ? { errorMessage: fatal.message } : {}),
    };
  }
}
