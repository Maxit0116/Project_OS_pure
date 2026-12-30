import { afterEach, describe, expect, it, vi } from "vitest";

import { normalizeModelProfile } from "../../contracts/settings.js";
import { createProviderAdapter } from "./providers.js";

afterEach(() => {
  vi.unstubAllGlobals();
});

function sseResponse(chunks: string[]): Response {
  const encoder = new TextEncoder();
  let index = 0;
  const stream = new ReadableStream<Uint8Array>({
    pull(controller) {
      if (index >= chunks.length) {
        controller.close();
        return;
      }
      controller.enqueue(encoder.encode(chunks[index]));
      index += 1;
    },
  });
  return new Response(stream, {
    status: 200,
    headers: { "Content-Type": "text/event-stream" },
  });
}

describe("provider completeStream", () => {
  it("streams OpenAI SSE text deltas and settles usage", async () => {
    const deltas: string[] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async () =>
        sseResponse([
          'data: {"choices":[{"delta":{"content":"Hel"}}]}\n\n',
          'data: {"choices":[{"delta":{"content":"lo"},"finish_reason":"stop"}],"usage":{"prompt_tokens":2,"completion_tokens":2}}\n\n',
          "data: [DONE]\n\n",
        ]),
      ),
    );
    const adapter = createProviderAdapter("openai_chat");
    const profile = normalizeModelProfile({
      id: "oai",
      name: "OpenAI",
      provider: "openai",
      model: "gpt-4o-mini",
      apiKeyRef: "ref",
    });
    const result = await adapter.completeStream!(profile, "sk-test", {
      userPrompt: "hi",
      onDelta: (delta) => {
        if (delta.kind === "text" && delta.text) deltas.push(delta.text);
      },
    });
    expect(deltas).toEqual(["Hel", "lo"]);
    expect(result.output).toBe("Hello");
    expect(result.finishReason).toBe("stop");
    expect(result.usageReported).toBe(true);
    expect(result.inputTokens).toBe(2);
    expect(result.outputTokens).toBe(2);
  });

  it("aborts an in-flight OpenAI stream", async () => {
    const encoder = new TextEncoder();
    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(
          encoder.encode('data: {"choices":[{"delta":{"content":"x"}}]}\n\n'),
        );
      },
      pull() {
        return new Promise(() => {});
      },
      cancel() {},
    });
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response(stream, { status: 200 })),
    );
    const adapter = createProviderAdapter("openai_chat");
    const profile = normalizeModelProfile({
      id: "oai",
      name: "OpenAI",
      provider: "openai",
      model: "gpt-4o-mini",
      apiKeyRef: "ref",
    });
    const controller = new AbortController();
    const pending = adapter.completeStream!(profile, "sk-test", {
      userPrompt: "hi",
      signal: controller.signal,
    });
    await Promise.resolve();
    controller.abort();
    await expect(pending).rejects.toThrow(/cancelled/i);
  });

  it("streams Anthropic SSE with cache usage telemetry", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () =>
        sseResponse([
          'event: message_start\ndata: {"type":"message_start","message":{"usage":{"input_tokens":12,"cache_read_input_tokens":10,"cache_creation_input_tokens":2}}}\n\n',
          'event: content_block_delta\ndata: {"type":"content_block_delta","delta":{"type":"text_delta","text":"Hi"}}\n\n',
          'event: message_delta\ndata: {"type":"message_delta","delta":{"stop_reason":"end_turn"},"usage":{"output_tokens":1}}\n\n',
          'event: message_stop\ndata: {"type":"message_stop"}\n\n',
        ]),
      ),
    );
    const adapter = createProviderAdapter("anthropic_messages");
    const profile = normalizeModelProfile({
      id: "an",
      name: "Anthropic",
      provider: "anthropic",
      model: "claude-3-5-sonnet-latest",
      apiKeyRef: "ref",
    });
    const result = await adapter.completeStream!(profile, "sk-test", {
      systemPrompt: "stable",
      userPrompt: "hi",
    });
    expect(result.output).toBe("Hi");
    expect(result.cacheReadInputTokens).toBe(10);
    expect(result.cacheCreationInputTokens).toBe(2);
    expect(result.inputTokens).toBe(12);
    expect(result.outputTokens).toBe(1);
  });

  it("streams Ollama NDJSON chunks", async () => {
    const encoder = new TextEncoder();
    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(
          encoder.encode(
            `${JSON.stringify({ message: { content: "Ok" }, done: false })}\n`,
          ),
        );
        controller.enqueue(
          encoder.encode(
            `${JSON.stringify({
              message: { content: "ay" },
              done: true,
              prompt_eval_count: 1,
              eval_count: 2,
            })}\n`,
          ),
        );
        controller.close();
      },
    });
    vi.stubGlobal(
      "fetch",
      vi.fn(async () =>
        new Response(stream, {
          status: 200,
          headers: { "Content-Type": "application/x-ndjson" },
        }),
      ),
    );
    const adapter = createProviderAdapter("ollama_chat");
    const profile = normalizeModelProfile({
      id: "ol",
      name: "Ollama",
      provider: "custom",
      apiFormat: "ollama_chat",
      model: "llama3.2",
      baseUrl: "http://127.0.0.1:11434",
      apiKeyRef: "",
    });
    const result = await adapter.completeStream!(profile, undefined, {
      userPrompt: "hi",
    });
    expect(result.output).toBe("Okay");
    expect(result.inputTokens).toBe(1);
    expect(result.outputTokens).toBe(2);
  });
});
