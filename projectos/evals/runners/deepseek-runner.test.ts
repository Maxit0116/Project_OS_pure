import { afterEach, describe, expect, it, vi } from "vitest";

import { getEvalTask } from "../tasks/index.js";
import { materializeFixture } from "../fixtures.js";
import { runEvalSuite } from "../runner.js";
import { applyExpectedOverlay } from "../fixtures.js";
import { gradeTask } from "../grader.js";
import { runWithTimeout } from "../runner.js";
import {
  createDeepSeekEvalRunner,
  DEFAULT_DEEPSEEK_MAX_RUN_TOKENS,
  resolveDeepSeekPathCOptions,
} from "./deepseek-runner.js";
import { createDeepSeekBaselineEvalRunner } from "./deepseek-baseline-runner.js";
import {
  countSystemMessages,
  createOpenAiCompatibleToolLoopModel,
  extractPromptCacheHitTokens,
  MissingApiKeyError,
  openAiChatCompletionsUrl,
  redactSecrets,
  resolveDeepSeekConfig,
  toOpenAiMessages,
  DEFAULT_DEEPSEEK_BASE_URL,
  DEFAULT_DEEPSEEK_MODEL,
} from "./openai-compatible-model.js";
import { normalizeRunnerAlias, createEvalRunnerByAlias } from "./resolve-runner.js";
import type {
  AgentModelTurnRequest,
  AgentToolLoopModel,
  AgentToolLoopOptions,
  AgentToolLoopResult,
} from "../../services/agent-tool-loop/index.js";
import * as agentToolLoop from "../../services/agent-tool-loop/index.js";

const disposers: Array<() => void> = [];

function stubLoopResult(
  options: AgentToolLoopOptions,
  overrides: Partial<AgentToolLoopResult> &
    Pick<AgentToolLoopResult, "status" | "stopReason">,
): AgentToolLoopResult {
  return {
    runId: options.runId,
    projectId: options.projectId,
    workspaceRoot: options.workspaceRoot,
    finalOutput: overrides.finalOutput ?? "done",
    turns: overrides.turns ?? [],
    events: overrides.events ?? [],
    fileDiffs: overrides.fileDiffs ?? [],
    verifications: overrides.verifications ?? [],
    usage: overrides.usage ?? {
      inputTokens: 0,
      outputTokens: 0,
      toolCalls: 0,
    },
    startedAt: overrides.startedAt ?? new Date().toISOString(),
    completedAt: overrides.completedAt ?? new Date().toISOString(),
    durationMs: overrides.durationMs ?? 1,
    status: overrides.status,
    stopReason: overrides.stopReason,
    ...(overrides.error ? { error: overrides.error } : {}),
  };
}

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
    expect(countSystemMessages(body.messages as Array<Record<string, unknown>>)).toBe(
      1,
    );
  });

  it("maps DeepSeek prompt_cache_hit_tokens and OpenAI cached_tokens into cacheReadInputTokens", async () => {
    expect(
      extractPromptCacheHitTokens({
        prompt_tokens: 100,
        prompt_cache_hit_tokens: 64,
        prompt_cache_miss_tokens: 36,
      }),
    ).toBe(64);
    expect(
      extractPromptCacheHitTokens({
        prompt_tokens: 100,
        prompt_tokens_details: { cached_tokens: 40 },
      }),
    ).toBe(40);
    // DeepSeek top-level wins when both are present.
    expect(
      extractPromptCacheHitTokens({
        prompt_tokens: 100,
        prompt_cache_hit_tokens: 70,
        prompt_tokens_details: { cached_tokens: 40 },
      }),
    ).toBe(70);

    const fetchImpl = vi.fn(async () =>
      jsonResponse({
        choices: [{ message: { content: "ok" }, finish_reason: "stop" }],
        usage: {
          prompt_tokens: 100,
          completion_tokens: 5,
          prompt_cache_hit_tokens: 64,
          prompt_cache_miss_tokens: 36,
          prompt_tokens_details: { cached_tokens: 64 },
        },
      }),
    );
    const model = createOpenAiCompatibleToolLoopModel({
      apiKey: "sk-test",
      fetchImpl: fetchImpl as unknown as typeof fetch,
      maxRetries: 0,
    });
    const response = await model.completeTurn({
      turn: 1,
      systemPrompt: "sys",
      userPrompt: "hi",
      messages: [{ role: "user", content: "hi" }],
      tools: [],
    });
    expect(response.usage).toEqual({
      inputTokens: 100,
      outputTokens: 5,
      cacheReadInputTokens: 64,
    });
  });

  it("sends exactly ONE system message when AgentToolLoop already included system in messages", async () => {
    const fetchImpl = vi.fn(async () =>
      jsonResponse({
        choices: [
          {
            message: { content: "done" },
            finish_reason: "stop",
          },
        ],
        usage: { prompt_tokens: 10, completion_tokens: 2 },
      }),
    );
    const model = createOpenAiCompatibleToolLoopModel({
      apiKey: "sk-test",
      fetchImpl: fetchImpl as unknown as typeof fetch,
      maxRetries: 0,
    });

    const systemPrompt =
      "You are a careful coding agent. Use tools to inspect and edit files.";
    await model.completeTurn({
      turn: 1,
      systemPrompt,
      userPrompt: "fix the bug",
      // Mirrors AgentToolLoop: system is already the first transcript message.
      messages: [
        { role: "system", content: systemPrompt },
        { role: "user", content: "fix the bug" },
      ],
      tools: [],
    });

    const init = (fetchImpl.mock.calls[0] as [unknown, RequestInit] | undefined)?.[1];
    const body = JSON.parse(String(init?.body)) as {
      messages: Array<Record<string, unknown>>;
      max_tokens: number;
    };
    expect(countSystemMessages(body.messages)).toBe(1);
    expect(body.messages[0]).toEqual({ role: "system", content: systemPrompt });
    expect(
      body.messages.filter((m) => m.role === "system" && m.content === systemPrompt),
    ).toHaveLength(1);
  });

  it("still prepends systemPrompt when messages have no system role", async () => {
    const messages = toOpenAiMessages({
      turn: 1,
      systemPrompt: "solo system",
      userPrompt: "hi",
      messages: [{ role: "user", content: "hi" }],
      tools: [],
    });
    expect(countSystemMessages(messages)).toBe(1);
    expect(messages[0]).toEqual({ role: "system", content: "solo system" });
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

  it("decouples per-completion maxOutputTokens from cumulative maxRunTokens budget", async () => {
    const seenBudgets: Array<{ maxTokens?: number }> = [];
    const spy = vi
      .spyOn(agentToolLoop, "runAgentToolLoop")
      .mockImplementation(async (options) => {
        seenBudgets.push({ maxTokens: options.budget?.maxTokens });
        return stubLoopResult(options, {
          status: "completed",
          stopReason: "completed",
          usage: { inputTokens: 1, outputTokens: 1, toolCalls: 0 },
        });
      });

    try {
      const runner = createDeepSeekEvalRunner({
        maxOutputTokens: 2048, // previously wrongly became maxTokens=16384
        modelOverride: {
          async completeTurn() {
            return { output: "done", finishReason: "stop" };
          },
        },
      });
      const { workspaceDir, dispose } = materializeFixture("bugfix-typo-constant");
      disposers.push(dispose);
      await runner.runTask({
        task: getEvalTask("bugfix-typo-constant"),
        workspaceDir,
      });
      expect(seenBudgets).toHaveLength(1);
      expect(seenBudgets[0]?.maxTokens).toBe(DEFAULT_DEEPSEEK_MAX_RUN_TOKENS);
      expect(seenBudgets[0]?.maxTokens).not.toBe(2048 * 8);
      expect(seenBudgets[0]?.maxTokens).toBeGreaterThanOrEqual(120_000);
    } finally {
      spy.mockRestore();
    }
  });

  it("honours explicit maxRunTokens independently of maxOutputTokens", async () => {
    const seenBudgets: number[] = [];
    const spy = vi
      .spyOn(agentToolLoop, "runAgentToolLoop")
      .mockImplementation(async (options) => {
        seenBudgets.push(options.budget?.maxTokens ?? -1);
        return stubLoopResult(options, {
          status: "completed",
          stopReason: "completed",
        });
      });
    try {
      const runner = createDeepSeekEvalRunner({
        maxOutputTokens: 2048,
        maxRunTokens: 175_000,
        modelOverride: {
          async completeTurn() {
            return { output: "ok", finishReason: "stop" };
          },
        },
      });
      const { workspaceDir, dispose } = materializeFixture("bugfix-typo-constant");
      disposers.push(dispose);
      await runner.runTask({
        task: getEvalTask("bugfix-typo-constant"),
        workspaceDir,
      });
      expect(seenBudgets).toEqual([175_000]);
    } finally {
      spy.mockRestore();
    }
  });

  it("treats max_turns as non-fatal stopReason and still grades a passing workspace", async () => {
    const spy = vi
      .spyOn(agentToolLoop, "runAgentToolLoop")
      .mockImplementation(async (options) => {
        applyExpectedOverlay(options.workspaceRoot, "bugfix-typo-constant");
        return stubLoopResult(options, {
          status: "budget_exhausted",
          stopReason: "max_turns",
          finalOutput: "stopped at max turns",
          turns: [
            {
              turn: 1,
              startedAt: new Date().toISOString(),
              completedAt: new Date().toISOString(),
              latencyMs: 1,
              assistantOutput: "edited",
              toolCalls: [
                {
                  callId: "c1",
                  toolName: "edit_patch",
                  ok: true,
                  content: "ok",
                  durationMs: 1,
                  data: { path: "src/greet.js" },
                },
              ],
              fileDiffs: [],
              verifications: [],
            },
          ],
          usage: { inputTokens: 10, outputTokens: 5, toolCalls: 1 },
        });
      });

    try {
      const task = getEvalTask("bugfix-typo-constant");
      const { workspaceDir, dispose } = materializeFixture("bugfix-typo-constant");
      disposers.push(dispose);
      const runner = createDeepSeekEvalRunner({
        modelOverride: {
          async completeTurn() {
            return { output: "x", finishReason: "stop" };
          },
        },
      });
      const trace = await runner.runTask({ task, workspaceDir });
      expect(trace.error).toBeUndefined();
      expect(trace.stopReason).toBe("max_turns");
      expect(trace.timedOut).toBeUndefined();

      const grade = gradeTask({ task, workspaceDir, trace });
      expect(grade.passed).toBe(true);
      expect(grade.failureTaxonomy).toBeNull();
    } finally {
      spy.mockRestore();
    }
  });

  it("continues multi-turn follow-ups after a soft max_turns stop on prompt 1", async () => {
    const promptsSeen: string[] = [];
    let call = 0;
    const spy = vi
      .spyOn(agentToolLoop, "runAgentToolLoop")
      .mockImplementation(async (options) => {
        call += 1;
        promptsSeen.push(options.userPrompt);
        applyExpectedOverlay(
          options.workspaceRoot,
          "multiturn-rename-then-extend",
        );
        return stubLoopResult(options, {
          status: call === 1 ? "budget_exhausted" : "completed",
          stopReason: call === 1 ? "max_turns" : "completed",
          finalOutput: call === 1 ? "hit max turns" : "follow-up done",
          turns: [
            {
              turn: 1,
              startedAt: new Date().toISOString(),
              completedAt: new Date().toISOString(),
              latencyMs: 1,
              assistantOutput: "ok",
              toolCalls: [],
              fileDiffs: [],
              verifications: [],
            },
          ],
          usage: { inputTokens: 2, outputTokens: 2, toolCalls: 0 },
        });
      });

    try {
      const task = getEvalTask("multiturn-rename-then-extend");
      expect(task.followUps?.length).toBeGreaterThan(0);
      const { workspaceDir, dispose } = materializeFixture(
        "multiturn-rename-then-extend",
      );
      disposers.push(dispose);
      const runner = createDeepSeekEvalRunner({
        modelOverride: {
          async completeTurn() {
            return { output: "ok", finishReason: "stop" };
          },
        },
      });
      const trace = await runner.runTask({ task, workspaceDir });
      expect(promptsSeen).toHaveLength(2);
      expect(promptsSeen[0]).toBe(task.prompt);
      expect(promptsSeen[1]).toBe(task.followUps![0]);
      expect(trace.error).toBeUndefined();
      expect(trace.stopReason).toBe("completed");
      expect(trace.turns).toBeGreaterThanOrEqual(2);
    } finally {
      spy.mockRestore();
    }
  });

  it("wraps tasks in BestOfNWorktreeRunner when bestOfN >= 2", async () => {
    const { BestOfNWorktreeRunner } = await import(
      "../../services/harness/best-of-n-worktree-runner.js"
    );
    const bonSpy = vi
      .spyOn(BestOfNWorktreeRunner.prototype, "run")
      .mockResolvedValue({
        winnerIndex: 0,
        attemptsRun: 1,
        escalated: false,
        promoted: true,
        candidates: [
          {
            attempt: 1,
            passed: true,
            tscClean: true,
            score: 1210,
            durationMs: 12,
            summary: "PASSED files=0 12ms",
          },
        ],
      });
    const loopSpy = vi
      .spyOn(agentToolLoop, "runAgentToolLoop")
      .mockImplementation(async (options: AgentToolLoopOptions) =>
        stubLoopResult(options, {
          status: "completed",
          stopReason: "completed",
        }),
      );

    try {
      const task = getEvalTask("bugfix-typo-constant");
      const { workspaceDir, dispose } = materializeFixture(
        task.fixtureId ?? task.id,
      );
      disposers.push(dispose);
      const runner = createDeepSeekEvalRunner({
        bestOfN: 2,
        bestOfNMode: "conditional",
        modelOverride: {
          async completeTurn() {
            return { output: "ok", finishReason: "stop" };
          },
        },
      });
      const trace = await runner.runTask({ task, workspaceDir });
      expect(bonSpy).toHaveBeenCalledTimes(1);
      expect(bonSpy.mock.calls[0]?.[0]).toEqual(
        expect.objectContaining({
          targetWorkspace: workspaceDir,
          maxAttempts: 2,
          mode: "conditional",
        }),
      );
      expect(trace.notes).toMatch(/best-of-n=2/);
      expect(trace.notes).toMatch(/mode=conditional/);
      expect(trace.notes).toMatch(/promoted=true/);
      expect(trace.bestOfN).toEqual(
        expect.objectContaining({
          maxAttempts: 2,
          attemptsRun: 1,
          escalated: false,
          winnerIndex: 0,
          winnerPassed: true,
          rescued: false,
        }),
      );
      // Inner loop runs only when BestOfN invokes runAttempt — mocked BonN
      // short-circuits, so AgentToolLoop stays unused.
      expect(loopSpy).not.toHaveBeenCalled();
    } finally {
      bonSpy.mockRestore();
      loopSpy.mockRestore();
    }
  });

  it("reports winning attempt turns + Best-of-N rescue telemetry", async () => {
    const { BestOfNWorktreeRunner } = await import(
      "../../services/harness/best-of-n-worktree-runner.js"
    );
    const bonSpy = vi
      .spyOn(BestOfNWorktreeRunner.prototype, "run")
      .mockImplementation(async (opts) => {
        // Simulate Attempt 1 (12 turns, fail) then Attempt 2 (10 turns, pass).
        await opts.runAttempt({
          attempt: 1,
          workspaceDir: `${opts.targetWorkspace}__a1`,
        });
        await opts.runAttempt({
          attempt: 2,
          workspaceDir: opts.targetWorkspace,
          priorFailureBrief: {
            attempt: 1,
            failedChecks: ["tsc"],
            typecheckErrors: [],
            testFailures: [],
            modifiedFiles: [],
            summary: "attempt 1 failed",
            avoidRepeating: [],
          },
        });
        return {
          winnerIndex: 1,
          attemptsRun: 2,
          escalated: true,
          promoted: true,
          candidates: [
            {
              attempt: 1,
              passed: false,
              tscClean: false,
              score: 10,
              durationMs: 12,
              summary: "FAILED",
            },
            {
              attempt: 2,
              passed: true,
              tscClean: true,
              score: 1210,
              durationMs: 10,
              summary: "PASSED",
            },
          ],
        };
      });

    let call = 0;
    const loopSpy = vi
      .spyOn(agentToolLoop, "runAgentToolLoop")
      .mockImplementation(async (options: AgentToolLoopOptions) => {
        call += 1;
        const turnCount = call === 1 ? 12 : 10;
        const now = new Date().toISOString();
        return stubLoopResult(options, {
          status: "completed",
          stopReason: "completed",
          turns: Array.from({ length: turnCount }, (_, i) => ({
            turn: i + 1,
            startedAt: now,
            completedAt: now,
            latencyMs: 1,
            assistantOutput: "x",
            toolCalls: [],
            fileDiffs: [],
            verifications: [],
          })),
        });
      });

    try {
      const task = getEvalTask("bugfix-typo-constant");
      const { workspaceDir, dispose } = materializeFixture(
        task.fixtureId ?? task.id,
      );
      disposers.push(dispose);
      applyExpectedOverlay(workspaceDir, task.fixtureId ?? task.id);
      const runner = createDeepSeekEvalRunner({
        bestOfN: 2,
        bestOfNMode: "conditional",
        modelOverride: {
          async completeTurn() {
            return { output: "ok", finishReason: "stop" };
          },
        },
      });
      const trace = await runner.runTask({ task, workspaceDir });
      expect(trace.turns).toBe(10);
      expect(trace.totalTurnsAcrossAttempts).toBe(22);
      expect(trace.bestOfN).toEqual({
        maxAttempts: 2,
        attemptsRun: 2,
        escalated: true,
        winnerIndex: 1,
        winnerPassed: true,
        rescued: true,
      });
      expect(trace.notes).toMatch(/rescued=true/);
      expect(trace.notes).toMatch(/winnerTurns=10/);
      expect(trace.notes).toMatch(/totalTurnsAcrossAttempts=22/);

      const grade = gradeTask({
        task: {
          ...task,
          grading: { ...task.grading, maxTurns: 18 },
        },
        workspaceDir,
        trace: {
          ...trace,
          toolCalls: [{ name: "write_file", ok: true, path: "src/greet.js" }],
          filesWritten: ["src/greet.js"],
        },
      });
      expect(grade.passed).toBe(true);
      expect(grade.turns).toBe(10);
      expect(grade.totalTurnsAcrossAttempts).toBe(22);
      expect(grade.bestOfN?.rescued).toBe(true);
    } finally {
      bonSpy.mockRestore();
      loopSpy.mockRestore();
    }
  });

  it("keeps single-shot path when bestOfN is 1 (default)", async () => {
    const { BestOfNWorktreeRunner } = await import(
      "../../services/harness/best-of-n-worktree-runner.js"
    );
    const bonSpy = vi.spyOn(BestOfNWorktreeRunner.prototype, "run");
    const loopSpy = vi
      .spyOn(agentToolLoop, "runAgentToolLoop")
      .mockImplementation(async (options: AgentToolLoopOptions) =>
        stubLoopResult(options, {
          status: "completed",
          stopReason: "completed",
        }),
      );

    try {
      const task = getEvalTask("bugfix-typo-constant");
      const { workspaceDir, dispose } = materializeFixture(
        task.fixtureId ?? task.id,
      );
      disposers.push(dispose);
      const runner = createDeepSeekEvalRunner({
        modelOverride: {
          async completeTurn() {
            return { output: "ok", finishReason: "stop" };
          },
        },
      });
      await runner.runTask({ task, workspaceDir });
      expect(bonSpy).not.toHaveBeenCalled();
      expect(loopSpy).toHaveBeenCalled();
    } finally {
      bonSpy.mockRestore();
      loopSpy.mockRestore();
    }
  });

  it("aborts AgentToolLoop on task timeout and preserves partial trajectory", async () => {
    let observedSignal: AbortSignal | undefined;
    const runner = {
      id: "partial-timeout",
      async runTask(ctx: {
        task: { id: string };
        signal?: AbortSignal;
      }) {
        observedSignal = ctx.signal;
        // Simulate a hang that still records tools before noticing abort.
        await new Promise<void>((resolve) => {
          const check = (): void => {
            if (ctx.signal?.aborted) resolve();
            else setTimeout(check, 5);
          };
          check();
        });
        return {
          taskId: ctx.task.id,
          turns: 2,
          durationMs: 40,
          toolCalls: [
            { name: "read_file", ok: true, path: "src/greet.js" },
            { name: "edit_patch", ok: true, path: "src/greet.js" },
          ],
          filesWritten: ["src/greet.js"],
          stopReason: "aborted",
          error: "Aborted",
          telemetry: { inputTokens: 9, outputTokens: 3, toolCalls: 2 },
        };
      },
    };

    const trace = await runWithTimeout({
      taskId: "bugfix-typo-constant",
      timeoutMs: 30,
      abortGraceMs: 500,
      run: (signal) =>
        runner.runTask({
          task: { id: "bugfix-typo-constant" },
          signal,
        }),
    });

    expect(observedSignal).toBeDefined();
    expect(observedSignal?.aborted).toBe(true);
    expect(trace.timedOut).toBe(true);
    expect(trace.toolCalls).toHaveLength(2);
    expect(trace.filesWritten).toEqual(["src/greet.js"]);
    expect(trace.turns).toBe(2);
    expect(trace.telemetry?.inputTokens).toBe(9);
    expect(trace.error).toMatch(/Exceeded task timeout/i);
  });

  it("V11-2: preserves partial turns/tokens on Best-of-N wall-clock timeout", async () => {
    const { BestOfNWorktreeRunner } = await import(
      "../../services/harness/best-of-n-worktree-runner.js"
    );
    const bonSpy = vi
      .spyOn(BestOfNWorktreeRunner.prototype, "run")
      .mockImplementation(async (opts) => {
        await opts.runAttempt({
          attempt: 1,
          workspaceDir: opts.targetWorkspace,
          signal: opts.signal,
        });
        // Simulate BoN aborting after partial progress (no salvage winner).
        throw new Error("BestOfNWorktreeRunner aborted");
      });
    let loopCalls = 0;
    const loopSpy = vi
      .spyOn(agentToolLoop, "runAgentToolLoop")
      .mockImplementation(async (options: AgentToolLoopOptions) => {
        loopCalls += 1;
        // First turn produces real telemetry, then hang until abort.
        if (options.signal) {
          await new Promise<void>((resolve) => {
            if (options.signal!.aborted) {
              resolve();
              return;
            }
            options.signal!.addEventListener("abort", () => resolve(), {
              once: true,
            });
          });
        }
        return stubLoopResult(options, {
          status: "aborted",
          stopReason: "aborted",
          error: "Aborted",
          turns: [
            {
              index: 0,
              assistantText: "working",
              toolCalls: [],
              finishReason: "stop",
            },
          ],
          usage: {
            inputTokens: 120,
            outputTokens: 40,
            toolCalls: 1,
            cacheReadInputTokens: 15,
          },
          events: [
            {
              kind: "post_edit_verifier",
              phase: "deterministic",
              passed: true,
            },
          ],
        });
      });

    try {
      const task = getEvalTask("bugfix-typo-constant");
      const { workspaceDir, dispose } = materializeFixture(
        task.fixtureId ?? task.id,
      );
      disposers.push(dispose);
      const controller = new AbortController();
      const runner = createDeepSeekEvalRunner({
        bestOfN: 2,
        modelOverride: {
          async completeTurn() {
            return { output: "ok", finishReason: "stop" };
          },
        },
      });

      const runPromise = runner.runTask({
        task,
        workspaceDir,
        signal: controller.signal,
      });
      await new Promise((r) => setTimeout(r, 20));
      controller.abort("Exceeded task timeout (90000 ms)");
      const trace = await runPromise;

      expect(loopCalls).toBeGreaterThanOrEqual(1);
      expect(trace.turns).toBeGreaterThan(0);
      expect(trace.telemetry?.inputTokens).toBeGreaterThan(0);
      expect(trace.telemetry?.outputTokens).toBeGreaterThan(0);
      expect(trace.telemetry?.promptCacheHitTokens).toBe(15);
      expect(trace.telemetry?.verifierMetrics?.checksRun).toBeGreaterThan(0);
      // Never the emptyTimeoutTrace zeros.
      expect(trace.turns).not.toBe(0);
      expect(trace.telemetry?.inputTokens).not.toBe(0);
    } finally {
      bonSpy.mockRestore();
      loopSpy.mockRestore();
    }
  });

  // Under full-suite load materializeFixture + BoN spies can exceed the default
  // 5s vitest timeout; keep this deterministic offline test generous.
  it(
    "V11-2: timeout-salvage promotion clears timedOut when BoN winner is green",
    async () => {
    const { BestOfNWorktreeRunner } = await import(
      "../../services/harness/best-of-n-worktree-runner.js"
    );
    const bonSpy = vi
      .spyOn(BestOfNWorktreeRunner.prototype, "run")
      .mockImplementation(async (opts) => {
        await opts.runAttempt({
          attempt: 1,
          workspaceDir: opts.targetWorkspace,
          signal: opts.signal,
        });
        // Salvage path: worktree already passed official tests + tsc.
        return {
          winnerIndex: 0,
          attemptsRun: 1,
          escalated: false,
          promoted: true,
          candidates: [
            {
              attempt: 1,
              passed: true,
              tscClean: true,
              score: 1210,
              durationMs: 80,
              summary: "PASSED files=1 (timeout salvage)",
            },
          ],
        };
      });
    const loopSpy = vi
      .spyOn(agentToolLoop, "runAgentToolLoop")
      .mockImplementation(async (options: AgentToolLoopOptions) => {
        // Produce progress first, then notice the wall-clock abort.
        if (options.signal && !options.signal.aborted) {
          await new Promise<void>((resolve) => {
            options.signal!.addEventListener("abort", () => resolve(), {
              once: true,
            });
            // If abort never comes, don't hang the suite.
            setTimeout(resolve, 200);
          });
        }
        return stubLoopResult(options, {
          status: "budget_exhausted",
          stopReason: "wall_clock",
          error: "Exceeded wall clock",
          turns: [
            {
              turn: 1,
              startedAt: new Date().toISOString(),
              completedAt: new Date().toISOString(),
              latencyMs: 1,
              assistantOutput: "fixed then hung on ad-hoc test",
              finishReason: "stop",
              toolCalls: [],
              fileDiffs: [],
              verifications: [],
            },
          ],
          usage: {
            inputTokens: 200,
            outputTokens: 50,
            toolCalls: 3,
          },
          fileDiffs: [
            {
              path: "src/circuit.ts",
              diff: "--- a/src/circuit.ts\n+++ b/src/circuit.ts\n+ok\n",
            },
          ],
        });
      });

    try {
      const task = getEvalTask("bugfix-typo-constant");
      const { workspaceDir, dispose } = materializeFixture(
        task.fixtureId ?? task.id,
      );
      disposers.push(dispose);
      const controller = new AbortController();
      const runner = createDeepSeekEvalRunner({
        bestOfN: 2,
        modelOverride: {
          async completeTurn() {
            return { output: "ok", finishReason: "stop" };
          },
        },
      });
      const runPromise = runner.runTask({
        task,
        workspaceDir,
        signal: controller.signal,
      });
      await new Promise((r) => setTimeout(r, 20));
      controller.abort("Exceeded task timeout");
      const trace = await runPromise;

      expect(trace.bestOfN?.winnerPassed).toBe(true);
      expect(trace.timedOut).toBeUndefined();
      expect(trace.error).toBeUndefined();
      expect(trace.turns).toBeGreaterThan(0);
      expect(trace.telemetry?.inputTokens).toBe(200);
      expect(trace.notes).toMatch(/timeout-salvage=promoted-green-worktree/);
    } finally {
      bonSpy.mockRestore();
      loopSpy.mockRestore();
    }
  },
    30_000,
  );
});

describe("V15-1 deepseek Path C defaults (explore opt-in)", () => {
  it("defaults enableExploreSubagent=false and zeroDiffFinishGate=true for deepseek", () => {
    expect(resolveDeepSeekPathCOptions({})).toMatchObject({
      enableExploreSubagent: false,
      zeroDiffFinishGate: true,
      postEditVerifier: true,
    });
    expect(
      resolveDeepSeekPathCOptions({ enableExploreSubagent: true })
        .enableExploreSubagent,
    ).toBe(true);
  });

  it("keeps deepseek-baseline pure (explore + zeroDiff + verifier all false)", () => {
    expect(
      resolveDeepSeekPathCOptions({ rawBaseline: true }),
    ).toMatchObject({
      enableExploreSubagent: false,
      zeroDiffFinishGate: false,
      postEditVerifier: false,
    });
    expect(createDeepSeekBaselineEvalRunner({}).id).toBe("deepseek-baseline");
  });

  it("wires opt-in --explore through createDeepSeekEvalRunner", async () => {
    const seen: AgentToolLoopOptions[] = [];
    const spy = vi
      .spyOn(agentToolLoop, "runAgentToolLoop")
      .mockImplementation(async (options) => {
        seen.push(options);
        return stubLoopResult(options, {
          status: "completed",
          stopReason: "completed",
        });
      });
    try {
      const { workspaceDir, dispose } = materializeFixture(
        "bugfix-typo-constant",
      );
      disposers.push(dispose);
      await createDeepSeekEvalRunner({
        enableExploreSubagent: true,
        modelOverride: {
          async completeTurn() {
            return { output: "ok", finishReason: "stop" };
          },
        },
      }).runTask({
        task: getEvalTask("bugfix-typo-constant"),
        workspaceDir,
      });
      expect(seen[0]?.enableExploreSubagent).toBe(true);
      expect(seen[0]?.zeroDiffFinishGate).toBe(true);
    } finally {
      spy.mockRestore();
    }
  });
});

