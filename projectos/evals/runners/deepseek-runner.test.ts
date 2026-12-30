import { afterEach, describe, expect, it, vi } from "vitest";

import { getEvalTask } from "../tasks/index.js";
import { materializeFixture } from "../fixtures.js";
import { runEvalSuite } from "../runner.js";
import {
  createDeepSeekEvalRunner,
} from "./deepseek-runner.js";
import {
  createOpenAiCompatibleToolLoopModel,
  MissingApiKeyError,
  openAiChatCompletionsUrl,
  redactSecrets,
  resolveDeepSeekConfig,
  DEFAULT_DEEPSEEK_BASE_URL,
  DEFAULT_DEEPSEEK_MODEL,
} from "./openai-compatible-model.js";
import { normalizeRunnerAlias, createEvalRunnerByAlias } from "./resolve-runner.js";
import type {
  AgentModelTurnRequest,
  AgentToolLoopModel,
} from "../../services/agent-tool-loop/index.js";

const disposers: Array<() => void> = [];

afterEach(() => {
  while (disposers.length > 0) {
    disposers.pop()?.();
  }
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

describe("openai-compatible model helpers", () => {
  it("builds DeepSeek chat completions URL from base", () => {
    expect(openAiChatCompletionsUrl("https://api.deepseek.com")).toBe(
      "https://api.deepseek.com/v1/chat/completions",
    );
    expect(openAiChatCompletionsUrl("https://api.deepseek.com/v1")).toBe(
      "https://api.deepseek.com/v1/chat/completions",
    );
    expect(
      openAiChatCompletionsUrl("https://example.com/v1/chat/completions"),
    ).toBe("https://example.com/v1/chat/completions");
  });

  it("redacts API keys and Bearer tokens from error strings", () => {
    const raw =
      'Authorization: Bearer sk-abcdefghijklmnop secret=dk-live-xyz123456 api_key="super-secret-key"';
    const redacted = redactSecrets(raw);
    expect(redacted).not.toContain("sk-abcdefghijklmnop");
    expect(redacted).not.toContain("dk-live-xyz123456");
    expect(redacted).not.toContain("super-secret-key");
    expect(redacted.toLowerCase()).toContain("[redacted]");
  });

  it("resolves DeepSeek config from env with defaults", () => {
    const config = resolveDeepSeekConfig({
      DEEPSEEK_API_KEY: " test-key ",
    } as NodeJS.ProcessEnv);
    expect(config.apiKey).toBe("test-key");
    expect(config.baseUrl).toBe(DEFAULT_DEEPSEEK_BASE_URL);
    expect(config.model).toBe(DEFAULT_DEEPSEEK_MODEL);
  });

  it("throws MissingApiKeyError when key is blank", () => {
    expect(() =>
      createOpenAiCompatibleToolLoopModel({ apiKey: "  " }),
    ).toThrow(MissingApiKeyError);
  });
});

describe("createOpenAiCompatibleToolLoopModel", () => {
  it("translates tool-call loops into AgentToolLoopModel responses", async () => {
    const fetchImpl = vi.fn(async () =>
      jsonResponse({
        choices: [
          {
            message: {
              content: null,
              tool_calls: [
                {
                  id: "call_1",
                  type: "function",
                  function: {
                    name: "read_file",
                    arguments: JSON.stringify({ path: "src/a.js" }),
                  },
                },
              ],
            },
            finish_reason: "tool_calls",
          },
        ],
        usage: { prompt_tokens: 11, completion_tokens: 7 },
      }),
    );

    const model = createOpenAiCompatibleToolLoopModel({
      apiKey: "sk-test-key-should-not-leak",
      fetchImpl: fetchImpl as unknown as typeof fetch,
      maxRetries: 0,
    });

    const request: AgentModelTurnRequest = {
      turn: 1,
      systemPrompt: "sys",
      userPrompt: "fix it",
      messages: [{ role: "user", content: "fix it" }],
      tools: [
        {
          type: "function",
          function: {
            name: "read_file",
            description: "read",
            parameters: { type: "object", properties: { path: { type: "string" } } },
          },
        },
      ],
    };

    const response = await model.completeTurn(request);
    expect(response.toolCalls).toEqual([
      { id: "call_1", name: "read_file", arguments: { path: "src/a.js" } },
    ]);
    expect(response.usage).toEqual({ inputTokens: 11, outputTokens: 7 });
    expect(response.finishReason).toBe("tool_calls");

    const firstCall = fetchImpl.mock.calls[0] as
      | [input: unknown, init?: RequestInit]
      | undefined;
    expect(firstCall).toBeDefined();
    const init = firstCall?.[1];
    expect(init).toBeDefined();
    const headers = (init as RequestInit).headers as Record<string, string>;
    expect(headers.Authorization).toBe("Bearer sk-test-key-should-not-leak");
    const body = JSON.parse(String((init as RequestInit).body)) as {
      tools: unknown[];
      messages: unknown[];
    };
    expect(body.tools).toHaveLength(1);
    expect(body.messages[0]).toMatchObject({ role: "system", content: "sys" });
  });

  it("retries on HTTP 429 then succeeds", async () => {
    const fetchImpl = vi
      .fn()
      .mockResolvedValueOnce(
        new Response("rate-limit", { status: 429 }),
      )
      .mockResolvedValueOnce(
        jsonResponse({
          choices: [
            {
              message: { content: "ok" },
              finish_reason: "stop",
            },
          ],
          usage: { prompt_tokens: 1, completion_tokens: 1 },
        }),
      );

    const retries: Array<{ status: number }> = [];
    const model = createOpenAiCompatibleToolLoopModel({
      apiKey: "sk-test",
      fetchImpl: fetchImpl as unknown as typeof fetch,
      maxRetries: 2,
      onRetry: (info) => retries.push({ status: info.status }),
    });

    const response = await model.completeTurn({
      turn: 1,
      systemPrompt: "",
      userPrompt: "hi",
      messages: [{ role: "user", content: "hi" }],
      tools: [],
    });
    expect(response.output).toBe("ok");
    expect(fetchImpl).toHaveBeenCalledTimes(2);
    expect(retries).toEqual([{ status: 429 }]);
  });

  it("retries on HTTP 503 then fails with redacted error", async () => {
    const fetchImpl = vi.fn(async () =>
      new Response('{"error":"boom Authorization: Bearer sk-secret-value-xyz"}', {
        status: 503,
      }),
    );
    const model = createOpenAiCompatibleToolLoopModel({
      apiKey: "sk.secret-value-xyz",
      fetchImpl: fetchImpl as unknown as typeof fetch,
      maxRetries: 1,
    });

    let message = "";
    try {
      await model.completeTurn({
        turn: 1,
        systemPrompt: "",
        userPrompt: "hi",
        messages: [{ role: "user", content: "hi" }],
        tools: [],
      });
    } catch (error) {
      message = error instanceof Error ? error.message : String(error);
    }
    expect(message).toMatch(/HTTP 503/);
    expect(message).not.toContain("sk-secret-value-xyz");
    expect(message).toMatch(/\[redacted\]/i);
    expect(fetchImpl.mock.calls.length).toBeGreaterThanOrEqual(2);
  });
});

describe("createDeepSeekEvalRunner", () => {
  it("gracefully reports missing DEEPSEEK_API_KEY without throwing", async () => {
    const previous = process.env.DEEPSEEK_API_KEY;
    delete process.env.DEEPSEEK_API_KEY;
    try {
      const runner = createDeepSeekEvalRunner({ id: "deepseek" });
      const { workspaceDir, dispose } = materializeFixture("bugfix-typo-constant");
      disposers.push(dispose);
      const trace = await runner.runTask({
        task: getEvalTask("bugfix-typo-constant"),
        workspaceDir,
      });
      expect(trace.error).toMatch(/DEEPSEEK_API_KEY is unset/i);
      expect(trace.toolCalls).toEqual([]);
      expect(trace.notes).toMatch(/skipped/i);
    } finally {
      if (previous === undefined) delete process.env.DEEPSEEK_API_KEY;
      else process.env.DEEPSEEK_API_KEY = previous;
    }
  });

  it("wires --runner deepseek alias and runs with an injected model", async () => {
    expect(normalizeRunnerAlias("deepseek")).toBe("deepseek");
    expect(normalizeRunnerAlias("openai-compatible")).toBe("openai-compatible");

    const scripted: AgentToolLoopModel = {
      async completeTurn() {
        return {
          output: "done",
          finishReason: "stop",
          usage: { inputTokens: 3, outputTokens: 5 },
        };
      },
    };

    const runner = createEvalRunnerByAlias("deepseek", {
      deepseek: { modelOverride: scripted },
    });
    expect(runner.id).toBe("deepseek");

    const { report } = await runEvalSuite({
      runner,
      tasks: [getEvalTask("bugfix-typo-constant")],
    });
    // Scripted model does not apply oracle overlay → grade fails, but runner executes.
    expect(report.total).toBe(1);
    expect(report.tasks[0]?.telemetry?.inputTokens).toBeGreaterThan(0);
  });

  it("maps live tool-call + edit_patch trajectory when model issues tools", async () => {
    let turn = 0;
    const scripted: AgentToolLoopModel = {
      async completeTurn(request) {
        turn += 1;
        if (turn === 1) {
          return {
            output: "",
            toolCalls: [
              {
                id: "t1",
                name: "read_file",
                arguments: { path: "src/greet.js" },
              },
            ],
            usage: { inputTokens: 4, outputTokens: 2 },
          };
        }
        // Stop after reading — no edits (grade fails) but proves tool mediation.
        void request;
        return {
          output: "inspected",
          finishReason: "stop",
          usage: { inputTokens: 4, outputTokens: 2 },
        };
      },
    };

    const { report, traces } = await runEvalSuite({
      runner: createDeepSeekEvalRunner({ modelOverride: scripted }),
      tasks: [getEvalTask("bugfix-typo-constant")],
    });
    expect(traces[0]?.toolCalls.some((c) => c.name === "read_file")).toBe(true);
    expect(report.tasks[0]?.telemetry?.toolCalls).toBeGreaterThan(0);
  });
});
