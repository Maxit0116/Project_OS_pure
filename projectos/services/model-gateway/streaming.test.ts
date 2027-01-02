import { describe, expect, it, vi } from "vitest";

import {
  LineBuffer,
  SseEventBuffer,
  createStreamAccumulator,
  parseAnthropicSseEvent,
  parseOllamaNdjsonLine,
  parseOpenAiSseData,
  parseSseBlock,
} from "./streaming.js";

describe("LineBuffer", () => {
  it("splits CRLF and LF lines and retains a partial tail", () => {
    const buffer = new LineBuffer();
    expect(buffer.push("a\r\nb\npar")).toEqual(["a", "b"]);
    expect(buffer.push("tial\n")).toEqual(["partial"]);
    expect(buffer.flush()).toBeUndefined();
  });
});

describe("parseSseBlock / SseEventBuffer", () => {
  it("parses multi-line data fields and ignores comments", () => {
    expect(
      parseSseBlock(": keep-alive\nevent: message_delta\ndata: {\"a\":1}\ndata: more"),
    ).toEqual({
      event: "message_delta",
      data: '{"a":1}\nmore',
    });
  });

  it("emits events on blank lines", () => {
    const sse = new SseEventBuffer();
    expect(sse.pushLine("data: hello")).toEqual([]);
    expect(sse.pushLine("")).toEqual([{ data: "hello" }]);
  });
});

describe("parseOpenAiSseData", () => {
  it("emits text, reasoning, finish, and usage deltas", () => {
    expect(
      parseOpenAiSseData(
        JSON.stringify({
          choices: [
            {
              delta: {
                content: "Hi",
                reasoning_content: "think",
              },
              finish_reason: null,
            },
          ],
        }),
      ),
    ).toEqual([
      { kind: "reasoning", text: "think" },
      { kind: "text", text: "Hi" },
    ]);

    expect(parseOpenAiSseData("[DONE]")).toEqual([{ kind: "finish" }]);

    expect(
      parseOpenAiSseData(
        JSON.stringify({
          choices: [{ delta: {}, finish_reason: "stop" }],
          usage: { prompt_tokens: 3, completion_tokens: 2 },
        }),
      ),
    ).toEqual([
      { kind: "finish", finishReason: "stop" },
      {
        kind: "usage",
        usage: {
          inputTokens: 3,
          outputTokens: 2,
          usageReported: true,
        },
      },
    ]);
  });

  it("reports invalid JSON as an error delta", () => {
    expect(parseOpenAiSseData("{nope")).toEqual([
      { kind: "error", error: "invalid_openai_sse_json" },
    ]);
  });
});

describe("parseAnthropicSseEvent", () => {
  it("parses text and thinking deltas plus cache usage", () => {
    expect(
      parseAnthropicSseEvent(
        "content_block_delta",
        JSON.stringify({
          type: "content_block_delta",
          delta: { type: "text_delta", text: "Hello" },
        }),
      ),
    ).toEqual([{ kind: "text", text: "Hello" }]);

    expect(
      parseAnthropicSseEvent(
        "content_block_delta",
        JSON.stringify({
          type: "content_block_delta",
          delta: { type: "thinking_delta", thinking: "plan" },
        }),
      ),
    ).toEqual([{ kind: "reasoning", text: "plan" }]);

    expect(
      parseAnthropicSseEvent(
        "message_start",
        JSON.stringify({
          type: "message_start",
          message: {
            usage: {
              input_tokens: 10,
              cache_read_input_tokens: 8,
              cache_creation_input_tokens: 2,
            },
          },
        }),
      ),
    ).toEqual([
      {
        kind: "usage",
        usage: {
          inputTokens: 10,
          cacheReadInputTokens: 8,
          cacheCreationInputTokens: 2,
          usageReported: true,
        },
      },
    ]);
  });
});

describe("parseOllamaNdjsonLine", () => {
  it("parses incremental content and a terminal done line with usage", () => {
    expect(
      parseOllamaNdjsonLine(
        JSON.stringify({ message: { content: "Wo" }, done: false }),
      ),
    ).toEqual([{ kind: "text", text: "Wo" }]);

    expect(
      parseOllamaNdjsonLine(
        JSON.stringify({
          message: { content: "rld" },
          done: true,
          done_reason: "stop",
          prompt_eval_count: 4,
          eval_count: 2,
        }),
      ),
    ).toEqual([
      { kind: "text", text: "rld" },
      {
        kind: "usage",
        usage: {
          inputTokens: 4,
          outputTokens: 2,
          usageReported: true,
        },
      },
      { kind: "finish", finishReason: "stop" },
    ]);
  });
});

describe("createStreamAccumulator", () => {
  it("accumulates text/reasoning and forwards deltas", () => {
    const seen: string[] = [];
    const accumulator = createStreamAccumulator((delta) => {
      if (delta.kind === "text" && delta.text) seen.push(delta.text);
    });
    accumulator.handle({ kind: "reasoning", text: "r1" });
    accumulator.handle({ kind: "text", text: "a" });
    accumulator.handle({ kind: "text", text: "b" });
    accumulator.handle({
      kind: "usage",
      usage: { inputTokens: 1, outputTokens: 2, usageReported: true },
    });
    accumulator.handle({ kind: "finish", finishReason: "stop" });
    expect(seen).toEqual(["a", "b"]);
    expect(accumulator.result()).toEqual({
      output: "ab",
      reasoning: "r1",
      finishReason: "stop",
      inputTokens: 1,
      outputTokens: 2,
      usageReported: true,
    });
  });

  it("throws on error deltas", () => {
    const accumulator = createStreamAccumulator();
    expect(() =>
      accumulator.handle({ kind: "error", error: "boom" }),
    ).toThrow(/boom/);
  });
});

describe("consumeSseResponse abort", () => {
  it("honours AbortSignal while reading an SSE body", async () => {
    const { consumeSseResponse } = await import("./streaming.js");
    const encoder = new TextEncoder();
    let pullCount = 0;
    const stream = new ReadableStream<Uint8Array>({
      pull(controller) {
        pullCount += 1;
        if (pullCount === 1) {
          controller.enqueue(encoder.encode("data: {\"choices\":[{\"delta\":{\"content\":\"x\"}}]}\n\n"));
          return;
        }
        // Stay open until abort cancels the reader.
        return new Promise(() => {});
      },
      cancel() {},
    });
    const response = new Response(stream, { status: 200 });
    const controller = new AbortController();
    const onEvent = vi.fn();
    const pending = consumeSseResponse(response, onEvent, controller.signal);
    await Promise.resolve();
    controller.abort();
    await expect(pending).rejects.toThrow(/cancelled/i);
    expect(onEvent).toHaveBeenCalled();
  });
});
