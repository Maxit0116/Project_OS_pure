import { describe, expect, it } from "vitest";

import { PlanExecuteReplanMachine } from "../planning/plan-machine.js";
import {
  ContextCompactionEngine,
  compactSession,
  compactSessionSync,
} from "./compactor.js";
import {
  estimateSessionTokens,
  estimateTokensFromText,
  thresholdTokens,
} from "./token-budget.js";
import type { CompactionSessionState, CompactionTurn } from "./types.js";

function bulky(seed: string, chars: number): string {
  const unit = `${seed}-payload-`;
  return unit.repeat(Math.ceil(chars / unit.length)).slice(0, chars);
}

function buildLongSession(options: {
  turns: number;
  goal: string;
  charsPerTool?: number;
  plan?: CompactionSessionState["taskPlan"];
}): CompactionSessionState {
  const charsPerTool = options.charsPerTool ?? 2_400;
  const turns: CompactionTurn[] = [];
  for (let i = 1; i <= options.turns; i += 1) {
    if (i === 1) {
      turns.push({
        turn: i,
        role: "user",
        content: options.goal,
      });
      continue;
    }
    if (i % 5 === 0) {
      const passTurn: CompactionTurn = {
        turn: i,
        role: "tool",
        toolName: "run_shell",
        isError: i % 10 === 0,
        content:
          i % 10 === 0
            ? `Error: test failed at turn ${i}\n${bulky("ERR", charsPerTool)}`
            : `PASS vitest suite turn ${i}\n${bulky("OUT", charsPerTool / 2)}`,
      };
      if (i % 10 !== 0) {
        passTurn.modifiedFiles = [`src/module_${Math.floor(i / 5)}.ts`];
      }
      turns.push(passTurn);
    } else if (i % 3 === 0) {
      turns.push({
        turn: i,
        role: "assistant",
        content: `I decided to patch src/feature.ts approach #${i}`,
        decisions: [`Use approach ${i} for feature`],
        modifiedFiles: ["src/feature.ts"],
      });
    } else {
      turns.push({
        turn: i,
        role: "tool",
        toolName: "read_file",
        content: bulky(`READ${i}`, charsPerTool),
      });
    }
  }
  return {
    goal: options.goal,
    constraints: ["preserve public API", "offline compaction ok"],
    ...(options.plan ? { taskPlan: options.plan } : {}),
    turns,
  };
}

describe("token budget estimator", () => {
  it("estimates tokens and flags the 70% threshold", () => {
    expect(estimateTokensFromText("abcd")).toBe(1);
    expect(estimateTokensFromText("a".repeat(400))).toBe(100);

    const state = buildLongSession({
      turns: 20,
      goal: "Long running goal",
      charsPerTool: 3_000,
    });
    const estimate = estimateSessionTokens(state, {
      contextWindowTokens: 8_000,
      thresholdRatio: 0.7,
    });
    expect(estimate.thresholdTokens).toBe(thresholdTokens({
      contextWindowTokens: 8_000,
      thresholdRatio: 0.7,
      keepRecentTurns: 6,
      artifactPreviewChars: 240,
      errorSnippetChars: 800,
      maxSummaryTokens: 4_000,
    }));
    expect(estimate.exceedsThreshold).toBe(true);
    expect(estimate.ratioUsed).toBeGreaterThan(0.7);
  });
});

describe("structured context compaction", () => {
  it("does not compact below the threshold", () => {
    const state: CompactionSessionState = {
      goal: "tiny",
      turns: [
        { turn: 1, role: "user", content: "hi" },
        { turn: 2, role: "assistant", content: "hello" },
      ],
    };
    const result = compactSessionSync(state, {
      budget: { contextWindowTokens: 100_000, thresholdRatio: 0.7 },
    });
    expect(result.compacted).toBe(false);
    expect(result.summary).toBeNull();
  });

  it("compacts older turns into a structured summary while keeping recent N verbatim", async () => {
    const machine = new PlanExecuteReplanMachine({
      idFactory: () => "plan_compact",
    });
    const plan = machine.createPlan({
      goal: "Implement AG-05 compaction",
      constraints: ["keep recent turns"],
      subtasks: [
        { id: "design", title: "Design summary schema" },
        {
          id: "implement",
          title: "Implement engine",
          dependsOn: ["design"],
        },
        {
          id: "tests",
          title: "Cover long sessions",
          dependsOn: ["implement"],
        },
      ],
    });
    machine.updatePlanStep({ subtaskId: "design", status: "completed" });
    machine.updatePlanStep({
      subtaskId: "implement",
      status: "in_progress",
    });

    const state = buildLongSession({
      turns: 40,
      goal: "Implement AG-05 compaction",
      charsPerTool: 2_800,
      plan: machine.getPlan(),
    });

    const engine = new ContextCompactionEngine({
      budget: {
        contextWindowTokens: 10_000,
        thresholdRatio: 0.7,
        keepRecentTurns: 6,
        maxSummaryTokens: 3_000,
      },
      offline: true,
    });

    expect(engine.needsCompaction(state)).toBe(true);
    const result = await engine.compact(state, {
      now: "2026-12-30T12:00:00.000Z",
    });

    expect(result.compacted).toBe(true);
    expect(result.summary).not.toBeNull();
    const summary = result.summary!;
    expect(summary.goal).toBe("Implement AG-05 compaction");
    expect(summary.constraints).toEqual(
      expect.arrayContaining(["preserve public API", "keep recent turns"]),
    );
    expect(summary.taskPlan?.id).toBe(plan.id);
    expect(summary.taskPlan?.subtasks.find((s) => s.id === "design")?.status).toBe(
      "completed",
    );
    expect(summary.modifiedFiles.length).toBeGreaterThan(0);
    expect(summary.modifiedFiles).toEqual(
      expect.arrayContaining(["src/feature.ts"]),
    );
    expect(summary.latestErrors.length).toBeGreaterThan(0);
    expect(summary.artifactPointers.length).toBeGreaterThan(0);
    expect(summary.generation).toBe(1);

    // Recent N turns kept verbatim (+ 1 summary turn)
    expect(result.retainedTurns.length).toBe(7);
    expect(result.retainedTurns[0]?.role).toBe("system_summary");
    const recentOriginal = state.turns.slice(-6);
    expect(result.retainedTurns.slice(1).map((t) => t.content)).toEqual(
      recentOriginal.map((t) => t.content),
    );

    // Token growth bounded vs pre-compaction
    expect(result.tokenEstimate.totalTokens).toBeLessThan(
      estimateSessionTokens(state, {
        contextWindowTokens: 10_000,
        thresholdRatio: 0.7,
      }).totalTokens,
    );
  });

  it("runs a 50+ turn session hitting 70% threshold multiple times with bounded growth", () => {
    const machine = new PlanExecuteReplanMachine({
      idFactory: () => "plan_long",
    });
    machine.createPlan({
      goal: "Long-running continuous development without losing the goal",
      constraints: ["never drop goal", "bound token growth"],
      subtasks: [
        { id: "s1", title: "Scaffold" },
        { id: "s2", title: "Iterate", dependsOn: ["s1"] },
        { id: "s3", title: "Verify", dependsOn: ["s2"] },
      ],
    });
    machine.updatePlanStep({ subtaskId: "s1", status: "completed" });

    let state = buildLongSession({
      turns: 55,
      goal: "Long-running continuous development without losing the goal",
      charsPerTool: 3_200,
      plan: machine.getPlan(),
    });

    const budget = {
      contextWindowTokens: 12_000,
      thresholdRatio: 0.7,
      keepRecentTurns: 4,
      maxSummaryTokens: 2_500,
      artifactPreviewChars: 160,
      errorSnippetChars: 600,
    } as const;

    const peaks: number[] = [];
    const afters: number[] = [];
    const reductions: number[] = [];
    let compactionCount = 0;
    let lastErrorSnippet = "";
    let lastModifiedFiles: string[] = [];

    // Simulate continuing the session: after each compaction, append more bulky turns
    // and compact again whenever the threshold is crossed.
    for (let round = 0; round < 5; round += 1) {
      const before = estimateSessionTokens(state, budget);
      if (!before.exceedsThreshold) {
        // Append more work to push over threshold again
        const base = state.turns[state.turns.length - 1]?.turn ?? 0;
        for (let i = 1; i <= 14; i += 1) {
          state.turns.push({
            turn: base + i,
            role: "tool",
            toolName: "run_shell",
            isError: i === 14,
            content:
              i === 14
                ? `Error: regression at round ${round}\n${bulky("LATE_ERR", 3_500)}`
                : bulky(`MORE${round}_${i}`, 3_200),
            modifiedFiles: [
              `projectos/services/agent-tool-loop/compaction/r${round}.ts`,
            ],
          });
        }
      }

      const estimate = estimateSessionTokens(state, budget);
      if (!estimate.exceedsThreshold) continue;

      peaks.push(estimate.totalTokens);
      const result = compactSessionSync(state, {
        budget,
        now: `2026-12-30T13:0${round}:00.000Z`,
        offline: true,
      });
      expect(result.compacted).toBe(true);
      compactionCount += 1;
      afters.push(result.tokenEstimate.totalTokens);
      reductions.push(estimate.totalTokens - result.tokenEstimate.totalTokens);

      expect(result.summary?.goal).toBe(
        "Long-running continuous development without losing the goal",
      );
      expect(result.summary?.modifiedFiles.length).toBeGreaterThan(0);
      expect(result.summary?.taskPlan?.subtasks[0]?.status).toBe("completed");
      lastModifiedFiles = result.summary?.modifiedFiles ?? [];
      if (result.summary?.latestErrors.length) {
        lastErrorSnippet =
          result.summary.latestErrors[result.summary.latestErrors.length - 1]!;
      }
      expect(result.tokenEstimate.totalTokens).toBeLessThan(estimate.totalTokens);
      // Each compaction must cut a meaningful fraction of the pre-compaction load.
      expect(
        result.tokenEstimate.totalTokens / estimate.totalTokens,
      ).toBeLessThan(0.6);

      state = result.nextState;
      // Continue session with a few fresh turns
      const lastTurn = state.turns[state.turns.length - 1]?.turn ?? 0;
      state.turns.push({
        turn: lastTurn + 1,
        role: "assistant",
        content: `Continuing after compaction generation ${result.summary?.generation}`,
        decisions: [`Resume from compaction gen ${result.summary?.generation}`],
      });
    }

    expect(compactionCount).toBeGreaterThanOrEqual(2);
    expect(peaks.length).toBeGreaterThanOrEqual(2);
    expect(reductions.every((r) => r > 0)).toBe(true);
    // Bound growth across rounds: later post-compaction totals should not
    // explode relative to the first post-compaction size.
    const maxAfter = Math.max(...afters);
    const firstAfter = afters[0]!;
    expect(maxAfter / firstAfter).toBeLessThan(2.5);

    expect(lastErrorSnippet.length).toBeGreaterThan(0);
    expect(lastModifiedFiles.length).toBeGreaterThan(0);
    expect(state.goal).toBe(
      "Long-running continuous development without losing the goal",
    );
    expect(state.priorSummaries?.[0]?.modifiedFiles.length).toBeGreaterThan(0);
  });

  it("optionally merges LLM narrative into key decisions without dropping structure", async () => {
    const state = buildLongSession({
      turns: 24,
      goal: "Goal with LLM assist",
      charsPerTool: 2_500,
    });
    let called = 0;
    const result = await compactSession(state, {
      budget: {
        contextWindowTokens: 8_000,
        thresholdRatio: 0.7,
        keepRecentTurns: 4,
      },
      offline: false,
      llmSummarizer: () => {
        called += 1;
        return "LLM: prefer incremental patch over rewrite";
      },
    });
    expect(called).toBe(1);
    expect(result.compacted).toBe(true);
    expect(result.summary?.keyDecisions.join("\n")).toMatch(/LLM: prefer/);
    expect(result.summary?.goal).toBe("Goal with LLM assist");
  });

  it("skips LLM summarizer in offline mode", async () => {
    const state = buildLongSession({
      turns: 24,
      goal: "Offline goal",
      charsPerTool: 2_500,
    });
    let called = 0;
    const result = await compactSession(state, {
      budget: {
        contextWindowTokens: 8_000,
        thresholdRatio: 0.7,
        keepRecentTurns: 4,
      },
      offline: true,
      llmSummarizer: () => {
        called += 1;
        return "should not run";
      },
    });
    expect(called).toBe(0);
    expect(result.compacted).toBe(true);
    expect(result.summary?.keyDecisions.join("\n")).not.toMatch(/should not run/);
  });
});
