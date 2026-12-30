/**
 * Token-level streaming helpers for OpenAI-compatible SSE, Anthropic Messages
 * SSE, and Ollama NDJSON chat streams. Parsers are pure and unit-tested; adapters
 * use them with AbortSignal-aware body readers.
 */

export type ProviderStreamDeltaKind =
  | "text"
  | "reasoning"
  | "usage"
  | "finish"
  | "error";

export interface ProviderStreamUsageDelta {
  inputTokens?: number;
  outputTokens?: number;
  cacheReadInputTokens?: number;
  cacheCreationInputTokens?: number;
  usageReported?: boolean;
}

export interface ProviderStreamDelta {
  kind: ProviderStreamDeltaKind;
  /** Incremental text or reasoning fragment (kinds `text` / `reasoning`). */
  text?: string;
  finishReason?: string;
  usage?: ProviderStreamUsageDelta;
  error?: string;
}

export type ProviderStreamHandler = (delta: ProviderStreamDelta) => void;

/** Split a buffered SSE / NDJSON byte stream into complete lines. */
export class LineBuffer {
  private buffer = "";

  push(chunk: string): string[] {
    this.buffer += chunk;
    const lines: string[] = [];
    while (true) {
      const nl = this.buffer.indexOf("\n");
      if (nl < 0) break;
      let line = this.buffer.slice(0, nl);
      this.buffer = this.buffer.slice(nl + 1);
      if (line.endsWith("\r")) line = line.slice(0, -1);
      lines.push(line);
    }
    return lines;
  }

  flush(): string | undefined {
    const rest = this.buffer;
    this.buffer = "";
    return rest.length > 0 ? rest : undefined;
  }
}

/**
 * Parse one SSE block (newline-separated `field: value` lines, blank line ends
 * the event). Returns `null` for keep-alives / comments with no data.
 */
export function parseSseBlock(block: string): { event?: string; data: string } | null {
  const trimmed = block.replace(/^\uFEFF/u, "").trimEnd();
  if (!trimmed) return null;
  let event: string | undefined;
  const dataLines: string[] = [];
  for (const rawLine of trimmed.split("\n")) {
    const line = rawLine.endsWith("\r") ? rawLine.slice(0, -1) : rawLine;
    if (!line || line.startsWith(":")) continue;
    const colon = line.indexOf(":");
    const field = colon < 0 ? line : line.slice(0, colon);
    let value = colon < 0 ? "" : line.slice(colon + 1);
    if (value.startsWith(" ")) value = value.slice(1);
    if (field === "event") event = value;
    else if (field === "data") dataLines.push(value);
  }
  if (dataLines.length === 0 && event === undefined) return null;
  return { ...(event !== undefined ? { event } : {}), data: dataLines.join("\n") };
}

/** Feed SSE text; emit complete events when a blank line is seen. */
export class SseEventBuffer {
  private pending: string[] = [];

  pushLine(line: string): Array<{ event?: string; data: string }> {
    if (line === "") {
      const block = this.pending.join("\n");
      this.pending = [];
      const parsed = parseSseBlock(block);
      return parsed ? [parsed] : [];
    }
    this.pending.push(line);
    return [];
  }

  flush(): Array<{ event?: string; data: string }> {
    if (this.pending.length === 0) return [];
    const block = this.pending.join("\n");
    this.pending = [];
    const parsed = parseSseBlock(block);
    return parsed ? [parsed] : [];
  }
}

export function parseOpenAiSseData(data: string): ProviderStreamDelta[] {
  const trimmed = data.trim();
  if (!trimmed) return [];
  if (trimmed === "[DONE]") {
    return [{ kind: "finish" }];
  }
  let decoded: unknown;
  try {
    decoded = JSON.parse(trimmed);
  } catch {
    return [{ kind: "error", error: "invalid_openai_sse_json" }];
  }
  if (!decoded || typeof decoded !== "object") {
    return [{ kind: "error", error: "invalid_openai_sse_payload" }];
  }
  const root = decoded as {
    choices?: Array<{
      delta?: {
        content?: string | null;
        reasoning_content?: string | null;
        reasoning?: string | null;
      };
      finish_reason?: string | null;
    }>;
    usage?: {
      prompt_tokens?: number;
      completion_tokens?: number;
    };
  };
  const deltas: ProviderStreamDelta[] = [];
  const choice = root.choices?.[0];
  const delta = choice?.delta;
  const reasoning =
    (typeof delta?.reasoning_content === "string" && delta.reasoning_content) ||
    (typeof delta?.reasoning === "string" && delta.reasoning) ||
    "";
  if (reasoning) {
    deltas.push({ kind: "reasoning", text: reasoning });
  }
  if (typeof delta?.content === "string" && delta.content.length > 0) {
    deltas.push({ kind: "text", text: delta.content });
  }
  if (typeof choice?.finish_reason === "string" && choice.finish_reason) {
    deltas.push({ kind: "finish", finishReason: choice.finish_reason });
  }
  if (root.usage) {
    deltas.push({
      kind: "usage",
      usage: {
        inputTokens: root.usage.prompt_tokens,
        outputTokens: root.usage.completion_tokens,
        usageReported: true,
      },
    });
  }
  return deltas;
}

export function parseAnthropicSseEvent(
  eventName: string | undefined,
  data: string,
): ProviderStreamDelta[] {
  const trimmed = data.trim();
  if (!trimmed) return [];
  let decoded: unknown;
  try {
    decoded = JSON.parse(trimmed);
  } catch {
    return [{ kind: "error", error: "invalid_anthropic_sse_json" }];
  }
  if (!decoded || typeof decoded !== "object") {
    return [{ kind: "error", error: "invalid_anthropic_sse_payload" }];
  }
  const root = decoded as Record<string, unknown>;
  const type =
    (typeof eventName === "string" && eventName.length > 0
      ? eventName
      : typeof root.type === "string"
        ? root.type
        : "") || "";

  if (type === "content_block_delta") {
    const delta = root.delta as Record<string, unknown> | undefined;
    if (!delta || typeof delta !== "object") return [];
    if (delta.type === "text_delta" && typeof delta.text === "string" && delta.text) {
      return [{ kind: "text", text: delta.text }];
    }
    if (
      (delta.type === "thinking_delta" || delta.type === "reasoning_delta") &&
      typeof delta.thinking === "string" &&
      delta.thinking
    ) {
      return [{ kind: "reasoning", text: delta.thinking }];
    }
    if (
      delta.type === "thinking_delta" &&
      typeof delta.text === "string" &&
      delta.text
    ) {
      return [{ kind: "reasoning", text: delta.text }];
    }
    return [];
  }

  if (type === "message_delta") {
    const deltas: ProviderStreamDelta[] = [];
    const delta = root.delta as { stop_reason?: string | null } | undefined;
    if (typeof delta?.stop_reason === "string" && delta.stop_reason) {
      deltas.push({ kind: "finish", finishReason: delta.stop_reason });
    }
    const usage = root.usage as
      | {
          output_tokens?: number;
          input_tokens?: number;
          cache_read_input_tokens?: number;
          cache_creation_input_tokens?: number;
        }
      | undefined;
    if (usage) {
      deltas.push({
        kind: "usage",
        usage: {
          ...(usage.input_tokens !== undefined
            ? { inputTokens: usage.input_tokens }
            : {}),
          ...(usage.output_tokens !== undefined
            ? { outputTokens: usage.output_tokens }
            : {}),
          ...(usage.cache_read_input_tokens !== undefined
            ? { cacheReadInputTokens: usage.cache_read_input_tokens }
            : {}),
          ...(usage.cache_creation_input_tokens !== undefined
            ? { cacheCreationInputTokens: usage.cache_creation_input_tokens }
            : {}),
          usageReported: true,
        },
      });
    }
    return deltas;
  }

  if (type === "message_start") {
    const message = root.message as
      | {
          usage?: {
            input_tokens?: number;
            output_tokens?: number;
            cache_read_input_tokens?: number;
            cache_creation_input_tokens?: number;
          };
        }
      | undefined;
    const usage = message?.usage;
    if (!usage) return [];
    return [
      {
        kind: "usage",
        usage: {
          ...(usage.input_tokens !== undefined
            ? { inputTokens: usage.input_tokens }
            : {}),
          ...(usage.output_tokens !== undefined
            ? { outputTokens: usage.output_tokens }
            : {}),
          ...(usage.cache_read_input_tokens !== undefined
            ? { cacheReadInputTokens: usage.cache_read_input_tokens }
            : {}),
          ...(usage.cache_creation_input_tokens !== undefined
            ? { cacheCreationInputTokens: usage.cache_creation_input_tokens }
            : {}),
          usageReported: true,
        },
      },
    ];
  }

  if (type === "message_stop") {
    return [{ kind: "finish" }];
  }

  if (type === "error") {
    const err = root.error as { message?: string } | undefined;
    return [
      {
        kind: "error",
        error:
          typeof err?.message === "string" && err.message
            ? err.message
            : "anthropic_stream_error",
      },
    ];
  }

  return [];
}

export function parseOllamaNdjsonLine(line: string): ProviderStreamDelta[] {
  const trimmed = line.trim();
  if (!trimmed) return [];
  let decoded: unknown;
  try {
    decoded = JSON.parse(trimmed);
  } catch {
    return [{ kind: "error", error: "invalid_ollama_ndjson" }];
  }
  if (!decoded || typeof decoded !== "object") {
    return [{ kind: "error", error: "invalid_ollama_ndjson_payload" }];
  }
  const root = decoded as {
    message?: { content?: string; thinking?: string };
    done?: boolean;
    done_reason?: string;
    prompt_eval_count?: number;
    eval_count?: number;
  };
  const deltas: ProviderStreamDelta[] = [];
  if (typeof root.message?.thinking === "string" && root.message.thinking) {
    deltas.push({ kind: "reasoning", text: root.message.thinking });
  }
  if (typeof root.message?.content === "string" && root.message.content) {
    deltas.push({ kind: "text", text: root.message.content });
  }
  if (root.done) {
    if (
      root.prompt_eval_count !== undefined ||
      root.eval_count !== undefined
    ) {
      deltas.push({
        kind: "usage",
        usage: {
          inputTokens: root.prompt_eval_count,
          outputTokens: root.eval_count,
          usageReported: true,
        },
      });
    }
    deltas.push({
      kind: "finish",
      ...(typeof root.done_reason === "string" && root.done_reason
        ? { finishReason: root.done_reason }
        : {}),
    });
  }
  return deltas;
}

const PROVIDER_MAX_STREAM_BYTES = 8 * 1024 * 1024;

export async function consumeSseResponse(
  response: Response,
  onEvent: (event: { event?: string; data: string }) => void,
  signal?: AbortSignal,
): Promise<void> {
  if (!response.ok) {
    throw new Error(`Model provider request failed (HTTP ${response.status})`);
  }
  if (!response.body) return;
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  const lines = new LineBuffer();
  const sse = new SseEventBuffer();
  let totalBytes = 0;

  const stop = () => {
    void reader.cancel().catch(() => undefined);
  };
  const aborted = new Promise<"aborted">((resolve) => {
    if (signal?.aborted) resolve("aborted");
    else signal?.addEventListener("abort", () => resolve("aborted"), { once: true });
  });
  if (signal?.aborted) stop();
  else signal?.addEventListener("abort", stop, { once: true });

  let pendingRead: Promise<unknown> | undefined;
  try {
    while (true) {
      const read = reader.read();
      pendingRead = read;
      const raced = await Promise.race([
        read.then((value) => ({ kind: "chunk" as const, value })),
        aborted.then(() => ({ kind: "aborted" as const })),
      ]);
      if (raced.kind === "aborted") break;
      const { done, value } = raced.value;
      if (done) break;
      totalBytes += value.byteLength;
      if (totalBytes > PROVIDER_MAX_STREAM_BYTES) {
        throw new Error(
          `Model provider stream exceeded ${PROVIDER_MAX_STREAM_BYTES} bytes`,
        );
      }
      for (const line of lines.push(decoder.decode(value, { stream: true }))) {
        for (const event of sse.pushLine(line)) onEvent(event);
      }
    }
    const tail = decoder.decode();
    if (tail) {
      for (const line of lines.push(tail)) {
        for (const event of sse.pushLine(line)) onEvent(event);
      }
    }
    const remainder = lines.flush();
    if (remainder !== undefined) {
      for (const event of sse.pushLine(remainder)) onEvent(event);
    }
    for (const event of sse.flush()) onEvent(event);
  } finally {
    signal?.removeEventListener("abort", stop);
    void pendingRead?.catch(() => undefined);
    try {
      reader.releaseLock();
    } catch {
      /* discarded */
    }
  }
  if (signal?.aborted) {
    throw new Error("Model request cancelled");
  }
}

export async function consumeNdjsonResponse(
  response: Response,
  onLine: (line: string) => void,
  signal?: AbortSignal,
): Promise<void> {
  if (!response.ok) {
    throw new Error(`Model provider request failed (HTTP ${response.status})`);
  }
  if (!response.body) return;
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  const lines = new LineBuffer();
  let totalBytes = 0;

  const stop = () => {
    void reader.cancel().catch(() => undefined);
  };
  const aborted = new Promise<"aborted">((resolve) => {
    if (signal?.aborted) resolve("aborted");
    else signal?.addEventListener("abort", () => resolve("aborted"), { once: true });
  });
  if (signal?.aborted) stop();
  else signal?.addEventListener("abort", stop, { once: true });

  let pendingRead: Promise<unknown> | undefined;
  try {
    while (true) {
      const read = reader.read();
      pendingRead = read;
      const raced = await Promise.race([
        read.then((value) => ({ kind: "chunk" as const, value })),
        aborted.then(() => ({ kind: "aborted" as const })),
      ]);
      if (raced.kind === "aborted") break;
      const { done, value } = raced.value;
      if (done) break;
      totalBytes += value.byteLength;
      if (totalBytes > PROVIDER_MAX_STREAM_BYTES) {
        throw new Error(
          `Model provider stream exceeded ${PROVIDER_MAX_STREAM_BYTES} bytes`,
        );
      }
      for (const line of lines.push(decoder.decode(value, { stream: true }))) {
        if (line.trim()) onLine(line);
      }
    }
    const tail = decoder.decode();
    if (tail) {
      for (const line of lines.push(tail)) {
        if (line.trim()) onLine(line);
      }
    }
    const remainder = lines.flush();
    if (remainder !== undefined && remainder.trim()) onLine(remainder);
  } finally {
    signal?.removeEventListener("abort", stop);
    void pendingRead?.catch(() => undefined);
    try {
      reader.releaseLock();
    } catch {
      /* discarded */
    }
  }
  if (signal?.aborted) {
    throw new Error("Model request cancelled");
  }
}

export interface AccumulatedStreamResult {
  output: string;
  reasoning?: string;
  finishReason?: string;
  inputTokens: number;
  outputTokens: number;
  cacheReadInputTokens?: number;
  cacheCreationInputTokens?: number;
  usageReported: boolean;
}

export function createStreamAccumulator(
  onDelta?: ProviderStreamHandler,
): {
  handle: ProviderStreamHandler;
  result: () => AccumulatedStreamResult;
} {
  let output = "";
  let reasoning = "";
  let finishReason: string | undefined;
  let inputTokens = 0;
  let outputTokens = 0;
  let cacheReadInputTokens: number | undefined;
  let cacheCreationInputTokens: number | undefined;
  let usageReported = false;

  return {
    handle(delta) {
      if (delta.kind === "text" && delta.text) output += delta.text;
      if (delta.kind === "reasoning" && delta.text) reasoning += delta.text;
      if (delta.kind === "finish" && delta.finishReason) {
        finishReason = delta.finishReason;
      }
      if (delta.kind === "usage" && delta.usage) {
        usageReported = delta.usage.usageReported !== false;
        if (delta.usage.inputTokens !== undefined) {
          inputTokens = delta.usage.inputTokens;
        }
        if (delta.usage.outputTokens !== undefined) {
          outputTokens = delta.usage.outputTokens;
        }
        if (delta.usage.cacheReadInputTokens !== undefined) {
          cacheReadInputTokens = delta.usage.cacheReadInputTokens;
        }
        if (delta.usage.cacheCreationInputTokens !== undefined) {
          cacheCreationInputTokens = delta.usage.cacheCreationInputTokens;
        }
      }
      if (delta.kind === "error" && delta.error) {
        throw new Error(delta.error);
      }
      onDelta?.(delta);
    },
    result() {
      return {
        output,
        ...(reasoning ? { reasoning } : {}),
        ...(finishReason ? { finishReason } : {}),
        inputTokens,
        outputTokens,
        ...(cacheReadInputTokens !== undefined
          ? { cacheReadInputTokens }
          : {}),
        ...(cacheCreationInputTokens !== undefined
          ? { cacheCreationInputTokens }
          : {}),
        usageReported,
      };
    },
  };
}
