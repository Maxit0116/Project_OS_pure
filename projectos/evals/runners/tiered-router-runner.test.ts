/**
 * Path C V22 — `--runner tiered-router` wiring tests (offline / no secrets).
 */
import { describe, expect, it } from "vitest";

import type {
  AgentModelTurnRequest,
  AgentModelTurnResponse,
  AgentToolLoopModel,
} from "../../services/agent-tool-loop/types.js";
import {
  EVAL_RUNNER_ALIASES,
  canonicalRunnerId,
  createEvalRunnerByAlias,
  normalizeRunnerAlias,
} from "./resolve-runner.js";
import {
  createTieredRouterEvalRunner,
  resolveTieredRouterModels,
  TIERED_ROUTER_RUNNER_ID,
} from "./tiered-router-runner.js";

function mockModel(label: string): AgentToolLoopModel {
  return {
    async completeTurn(
      _request: AgentModelTurnRequest,
    ): Promise<AgentModelTurnResponse> {
      return {
        output: `${label}:ok`,
        finishReason: "stop",
        usage: { inputTokens: 3, outputTokens: 1 },
      };
    },
  };
}

describe("tiered-router runner alias", () => {
  it("registers --runner tiered-router alongside grok-build and deepseek", () => {
    expect(EVAL_RUNNER_ALIASES).toContain("tiered-router");
    expect(EVAL_RUNNER_ALIASES).toContain("grok-build");
    expect(EVAL_RUNNER_ALIASES).toContain("deepseek");
    expect(normalizeRunnerAlias("tiered-router")).toBe("tiered-router");
    expect(canonicalRunnerId("tiered-router")).toBe("tiered-router");
  });

  it("createEvalRunnerByAlias builds a tiered-router id", () => {
    const runner = createEvalRunnerByAlias("tiered-router", {
      tieredRouter: { modelOverride: mockModel("fast") },
    });
    expect(runner.id).toBe(TIERED_ROUTER_RUNNER_ID);
  });
});

describe("resolveTieredRouterModels", () => {
  it("reports missing fast-tier key without leaking secrets", () => {
    const prev = process.env.DEEPSEEK_API_KEY;
    delete process.env.DEEPSEEK_API_KEY;
    try {
      const resolved = resolveTieredRouterModels({});
      expect("missingKey" in resolved).toBe(true);
      if ("missingKey" in resolved) {
        expect(resolved.missingKey).toMatch(/DEEPSEEK_API_KEY/i);
        expect(resolved.missingKey).not.toMatch(/sk-|Bearer /i);
      }
    } finally {
      if (prev !== undefined) process.env.DEEPSEEK_API_KEY = prev;
    }
  });

  it("single-provider fallback when flagship unset (injected fast model)", () => {
    const resolved = resolveTieredRouterModels({
      modelOverride: mockModel("fast"),
    });
    expect("missingKey" in resolved).toBe(false);
    if ("missingKey" in resolved) return;
    expect(resolved.flagshipConfigured).toBe(false);
    expect(resolved.router.isFlagshipAvailable()).toBe(false);
  });

  it("marks flagship configured when flagshipModelOverride is provided", () => {
    const resolved = resolveTieredRouterModels({
      modelOverride: mockModel("fast"),
      flagshipModelOverride: mockModel("flagship"),
    });
    expect("missingKey" in resolved).toBe(false);
    if ("missingKey" in resolved) return;
    expect(resolved.flagshipConfigured).toBe(true);
  });
});

describe("createTieredRouterEvalRunner", () => {
  it("skips gracefully when DEEPSEEK_API_KEY is unset", async () => {
    const prev = process.env.DEEPSEEK_API_KEY;
    delete process.env.DEEPSEEK_API_KEY;
    try {
      const runner = createTieredRouterEvalRunner({});
      const trace = await runner.runTask({
        task: {
          id: "noop",
          name: "noop",
          category: "bugfix",
          suites: ["core"],
          prompt: "noop",
          grading: {},
        },
        workspaceDir: "/tmp",
        attempt: 1,
      } as never);
      expect(trace.error).toMatch(/DEEPSEEK_API_KEY/i);
      expect(trace.notes).toMatch(/tiered-router skipped/i);
    } finally {
      if (prev !== undefined) process.env.DEEPSEEK_API_KEY = prev;
    }
  });
});
