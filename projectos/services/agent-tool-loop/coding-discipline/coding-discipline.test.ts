import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";

import { writeCapabilityContext } from "../../harness/tool-policy.js";
import { runAgentToolLoop } from "../loop-engine.js";
import {
  assertPrefixCacheSafe,
  buildCacheablePrefix,
  PromptCacheTelemetryTracker,
} from "../model-tiering/prefix-stability.js";
import type {
  AgentModelTurnRequest,
  AgentModelTurnResponse,
  AgentToolLoopEvent,
  AgentToolLoopModel,
} from "../types.js";
import {
  DEFAULT_CODING_SYSTEM_PROMPT,
  EXPLORE_TO_EDIT_NUDGE,
  LEGACY_CODING_PREFIX_FOOTPRINT,
  PRE_FINISH_VERIFICATION_NUDGE,
  createCodingDisciplineState,
  footprintReductionRatio,
  measureCodingPrefixFootprint,
  measureToolSchemaReduction,
  observeToolResultsForDiscipline,
  resolveCodingDiscipline,
  shouldInjectExploreToEditNudge,
  shouldInjectPreFinishVerificationNudge,
} from "./index.js";

const roots: string[] = [];

afterEach(() => {
  for (const root of roots.splice(0)) {
    rmSync(root, { recursive: true, force: true });
  }
});

function tempWorkspace(): string {
  const root = mkdtempSync(join(tmpdir(), "atl-discipline-"));
  roots.push(root);
  mkdirSync(join(root, ".projectos"), { recursive: true });
  mkdirSync(join(root, "src"), { recursive: true });
  return root;
}

class ScriptedModel implements AgentToolLoopModel {
  private readonly responses: AgentModelTurnResponse[];
  private index = 0;
  readonly requests: AgentModelTurnRequest[] = [];

  constructor(responses: AgentModelTurnResponse[]) {
    this.responses = responses;
  }

  async completeTurn(
    request: AgentModelTurnRequest,
  ): Promise<AgentModelTurnResponse> {
    this.requests.push(request);
    const next = this.responses[this.index];
    this.index += 1;
    if (!next) {
      return { output: "done", finishReason: "stop" };
    }
    return next;
  }
}

function policyForSrc() {
  return {
    ...writeCapabilityContext({
      mode: "change",
      allowedWritePaths: ["src"],
    }),
    allowedReadPaths: ["src"],
  };
}

describe("coding prefix footprint + cache stability", () => {
  it("cuts estimated prefix tokens by ≥30% vs V5 baseline (golden default)", () => {
    const footprint = measureCodingPrefixFootprint(
      DEFAULT_CODING_SYSTEM_PROMPT,
      "golden",
    );
    const reduction = footprintReductionRatio(footprint);
    expect(footprint.systemPromptChars).toBeLessThan(
      LEGACY_CODING_PREFIX_FOOTPRINT.systemPromptChars,
    );
    expect(footprint.toolsJsonChars).toBeLessThan(
      LEGACY_CODING_PREFIX_FOOTPRINT.toolsJsonChars,
    );
    expect(footprint.estimatedPrefixTokens).toBeLessThanOrEqual(
      Math.floor(LEGACY_CODING_PREFIX_FOOTPRINT.estimatedPrefixTokens * 0.7),
    );
    expect(reduction).toBeGreaterThanOrEqual(0.3);
    expect(footprint.toolCount).toBe(6);
  });

  it("keeps full profile at 17 tools for legacy callers", () => {
    const footprint = measureCodingPrefixFootprint(
      DEFAULT_CODING_SYSTEM_PROMPT,
      "full",
    );
    expect(footprint.toolCount).toBe(17);
  });

  it("reduces golden tool schema by ≥40% vs full profile", () => {
    const { golden, full, toolsJsonReductionRatio, estimatedTokenReductionRatio } =
      measureToolSchemaReduction();
    expect(golden.toolCount).toBe(6);
    expect(full.toolCount).toBe(17);
    expect(toolsJsonReductionRatio).toBeGreaterThanOrEqual(0.4);
    expect(estimatedTokenReductionRatio).toBeGreaterThanOrEqual(0.4);
  });

  it("keeps the default coding system prompt byte-stable / cache-safe", () => {
    expect(() =>
      assertPrefixCacheSafe(DEFAULT_CODING_SYSTEM_PROMPT),
    ).not.toThrow();
    const a = measureCodingPrefixFootprint();
    const b = measureCodingPrefixFootprint();
    expect(a.prefixHash).toBe(b.prefixHash);
    expect(a.systemPrompt).toBe(DEFAULT_CODING_SYSTEM_PROMPT);
  });

  it("preserves AG-12 prefix hash across multi-turn loop runs", async () => {
    const root = tempWorkspace();
    writeFileSync(join(root, "src/a.ts"), "export const a = 1;\n", "utf8");

    const model = new ScriptedModel([
      {
        output: "read",
        toolCalls: [
          { id: "t1", name: "read_file", arguments: { path: "src/a.ts" } },
        ],
      },
      {
        output: "read again",
        toolCalls: [
          { id: "t2", name: "read_file", arguments: { path: "src/a.ts" } },
        ],
      },
      { output: "done", finishReason: "stop" },
    ]);

    const events: AgentToolLoopEvent[] = [];
    const result = await runAgentToolLoop({
      toolProfile: "full",
      workspaceRoot: root,
      projectId: "proj_cache",
      runId: "run_cache",
      userPrompt: "inspect",
      model,
      policy: policyForSrc(),
      modelTiering: true,
      codingDiscipline: false,
      budget: { maxTurns: 4 },
      onEvent: (event) => events.push(event),
    });

    expect(result.status).toBe("completed");
    const cacheEvents = events.filter((e) => e.kind === "prompt_cache");
    expect(cacheEvents.length).toBeGreaterThanOrEqual(2);
    const hashes = new Set(
      cacheEvents.map((e) => (e.kind === "prompt_cache" ? e.prefixHash : "")),
    );
    expect(hashes.size).toBe(1);
    expect(cacheEvents.every((e) => e.kind === "prompt_cache" && e.prefixStable)).toBe(
      true,
    );

    // Explicit tracker sanity: same snapshot stays stable.
    const snap = buildCacheablePrefix({
      systemPrompt: model.requests[0]!.systemPrompt,
      tools: model.requests[0]!.tools,
    });
    const tracker = new PromptCacheTelemetryTracker();
    const t1 = tracker.record({
      turn: 1,
      phase: "coder",
      snapshot: snap,
      modelId: "m",
      inputTokens: 10,
      outputTokens: 5,
    });
    const t2 = tracker.record({
      turn: 2,
      phase: "coder",
      snapshot: snap,
      modelId: "m",
      inputTokens: 12,
      outputTokens: 4,
    });
    expect(t1.prefixHash).toBe(t2.prefixHash);
    expect(t2.prefixStable).toBe(true);
  });
});

describe("explore-to-edit nudge", () => {
  it("triggers once when ≥50% turns elapsed with zero edits", async () => {
    const root = tempWorkspace();
    writeFileSync(join(root, "src/a.ts"), "export const a = 1;\n", "utf8");

    const model = new ScriptedModel([
      {
        output: "explore 1",
        toolCalls: [
          { id: "r1", name: "read_file", arguments: { path: "src/a.ts" } },
        ],
      },
      {
        output: "explore 2",
        toolCalls: [
          { id: "r2", name: "read_file", arguments: { path: "src/a.ts" } },
        ],
      },
      {
        output: "explore 3 after nudge",
        toolCalls: [
          { id: "r3", name: "read_file", arguments: { path: "src/a.ts" } },
        ],
      },
      { output: "still exploring", finishReason: "stop" },
    ]);

    const events: AgentToolLoopEvent[] = [];
    const result = await runAgentToolLoop({
      toolProfile: "full",
      workspaceRoot: root,
      projectId: "proj_explore",
      runId: "run_explore",
      userPrompt: "find the bug",
      model,
      policy: policyForSrc(),
      codingDiscipline: true,
      budget: { maxTurns: 4 },
      onEvent: (event) => events.push(event),
    });

    expect(result.status).toBe("completed");
    const nudges = events.filter(
      (e) => e.kind === "coding_discipline" && e.nudge === "explore_to_edit",
    );
    expect(nudges).toHaveLength(1);
    // After 2 of 4 turns consumed, turn 3 should see the nudge.
    expect(nudges[0]).toMatchObject({ turn: 3 });

    const turn3 = model.requests[2]!;
    const trailing = turn3.messages.filter((m) => m.role === "user");
    expect(
      trailing.some((m) => m.content.includes(EXPLORE_TO_EDIT_NUDGE.slice(0, 40))),
    ).toBe(true);
    // System prompt prefix unchanged.
    expect(turn3.systemPrompt).toBe(model.requests[0]!.systemPrompt);
  });

  it("does not trigger once an edit occurs", async () => {
    const root = tempWorkspace();
    writeFileSync(
      join(root, "src/a.ts"),
      "export const a = 1;\n",
      "utf8",
    );

    const model = new ScriptedModel([
      {
        output: "read",
        toolCalls: [
          { id: "r1", name: "read_file", arguments: { path: "src/a.ts" } },
        ],
      },
      {
        output: "edit",
        toolCalls: [
          {
            id: "e1",
            name: "edit_patch",
            arguments: {
              path: "src/a.ts",
              hunks: [{ oldText: "a = 1", newText: "a = 2" }],
            },
          },
        ],
      },
      {
        output: "read more",
        toolCalls: [
          { id: "r2", name: "read_file", arguments: { path: "src/a.ts" } },
        ],
      },
      { output: "done", finishReason: "stop" },
    ]);

    const events: AgentToolLoopEvent[] = [];
    await runAgentToolLoop({
      toolProfile: "full",
      workspaceRoot: root,
      projectId: "proj_edited",
      runId: "run_edited",
      userPrompt: "bump a",
      model,
      policy: policyForSrc(),
      codingDiscipline: {
        exploreToEditNudge: true,
        // Avoid pre-finish interference for this assertion.
        preFinishVerificationNudge: false,
      },
      budget: { maxTurns: 4 },
      onEvent: (event) => events.push(event),
    });

    const nudges = events.filter(
      (e) => e.kind === "coding_discipline" && e.nudge === "explore_to_edit",
    );
    expect(nudges).toHaveLength(0);
    expect(readFileSync(join(root, "src/a.ts"), "utf8")).toContain("a = 2");
  });

  it("unit: threshold helpers are deterministic", () => {
    const state = createCodingDisciplineState();
    expect(
      shouldInjectExploreToEditNudge({
        enabled: true,
        state,
        turnsCompleted: 1,
        maxTurns: 4,
      }),
    ).toBe(false);
    expect(
      shouldInjectExploreToEditNudge({
        enabled: true,
        state,
        turnsCompleted: 2,
        maxTurns: 4,
      }),
    ).toBe(true);
    state.editCount = 1;
    expect(
      shouldInjectExploreToEditNudge({
        enabled: true,
        state,
        turnsCompleted: 3,
        maxTurns: 4,
      }),
    ).toBe(false);
  });
});

describe("pre-finish verification nudge", () => {
  it("triggers once when source edits lack subsequent verification", async () => {
    const root = tempWorkspace();
    writeFileSync(
      join(root, "src/math.ts"),
      "export function add(a: number, b: number) { return a + b; }\n",
      "utf8",
    );

    const model = new ScriptedModel([
      {
        output: "patch",
        toolCalls: [
          {
            id: "e1",
            name: "edit_patch",
            arguments: {
              path: "src/math.ts",
              hunks: [
                {
                  oldText: "return a + b;",
                  newText: "return a + b; // ok",
                },
              ],
            },
          },
        ],
      },
      // First attempt to finish without verification → nudge.
      { output: "all done", finishReason: "stop" },
      // After nudge, run diagnostics then finish.
      {
        output: "verify",
        toolCalls: [
          {
            id: "d1",
            name: "lsp_diagnostics",
            arguments: { paths: ["src/math.ts"] },
          },
        ],
      },
      { output: "verified done", finishReason: "stop" },
    ]);

    const events: AgentToolLoopEvent[] = [];
    const result = await runAgentToolLoop({
      toolProfile: "full",
      workspaceRoot: root,
      projectId: "proj_prefinish",
      runId: "run_prefinish",
      userPrompt: "tweak add",
      model,
      policy: policyForSrc(),
      codingDiscipline: true,
      lspDiagnostics: {
        async getDiagnostics() {
          return [];
        },
      },
      budget: { maxTurns: 6 },
      onEvent: (event) => events.push(event),
    });

    expect(result.status).toBe("completed");
    const nudges = events.filter(
      (e) =>
        e.kind === "coding_discipline" && e.nudge === "pre_finish_verification",
    );
    expect(nudges).toHaveLength(1);

    // The turn after the nudge must include the verification hint as a user msg.
    const postNudgeRequest = model.requests[2]!;
    expect(
      postNudgeRequest.messages.some(
        (m) =>
          m.role === "user" &&
          m.content.includes(PRE_FINISH_VERIFICATION_NUDGE.slice(0, 40)),
      ),
    ).toBe(true);
    // Cached system prompt unchanged across turns.
    expect(model.requests.every((r) => r.systemPrompt === model.requests[0]!.systemPrompt)).toBe(
      true,
    );
    expect(result.finalOutput).toMatch(/verified done/i);
  });

  it("allows immediate exit once verified (or if no turns remain)", async () => {
    const root = tempWorkspace();
    writeFileSync(
      join(root, "src/math.ts"),
      "export function add(a: number, b: number) { return a - b; }\n",
      "utf8",
    );

    const verifiedModel = new ScriptedModel([
      {
        output: "patch",
        toolCalls: [
          {
            id: "e1",
            name: "edit_patch",
            arguments: {
              path: "src/math.ts",
              hunks: [
                { oldText: "return a - b;", newText: "return a + b;" },
              ],
            },
          },
        ],
      },
      {
        output: "diag",
        toolCalls: [
          {
            id: "d1",
            name: "lsp_diagnostics",
            arguments: { paths: ["src/math.ts"] },
          },
        ],
      },
      { output: "ship it", finishReason: "stop" },
    ]);

    const events: AgentToolLoopEvent[] = [];
    const result = await runAgentToolLoop({
      toolProfile: "full",
      workspaceRoot: root,
      projectId: "proj_verified",
      runId: "run_verified",
      userPrompt: "fix add",
      model: verifiedModel,
      policy: policyForSrc(),
      codingDiscipline: true,
      lspDiagnostics: {
        async getDiagnostics() {
          return [];
        },
      },
      budget: { maxTurns: 5 },
      onEvent: (event) => events.push(event),
    });

    expect(result.status).toBe("completed");
    expect(result.finalOutput).toMatch(/ship it/i);
    const nudges = events.filter(
      (e) =>
        e.kind === "coding_discipline" && e.nudge === "pre_finish_verification",
    );
    expect(nudges).toHaveLength(0);

    // No turns remain → allow exit even without verification.
    const tightRoot = tempWorkspace();
    writeFileSync(
      join(tightRoot, "src/b.ts"),
      "export const b = 1;\n",
      "utf8",
    );
    const tightModel = new ScriptedModel([
      {
        output: "edit",
        toolCalls: [
          {
            id: "e1",
            name: "edit_patch",
            arguments: {
              path: "src/b.ts",
              hunks: [{ oldText: "b = 1", newText: "b = 2" }],
            },
          },
        ],
      },
      { output: "forced finish", finishReason: "stop" },
    ]);
    const tightEvents: AgentToolLoopEvent[] = [];
    const tight = await runAgentToolLoop({
      toolProfile: "full",
      workspaceRoot: tightRoot,
      projectId: "proj_tight",
      runId: "run_tight",
      userPrompt: "bump",
      model: tightModel,
      policy: policyForSrc(),
      codingDiscipline: true,
      // After edit turn (1) + finish turn (2), no turns remain beyond 2.
      budget: { maxTurns: 2 },
      onEvent: (event) => tightEvents.push(event),
    });
    expect(tight.status).toBe("completed");
    expect(
      tightEvents.filter(
        (e) =>
          e.kind === "coding_discipline" &&
          e.nudge === "pre_finish_verification",
      ),
    ).toHaveLength(0);
  });

  it("unit: one nudge per edit cycle; resets after a new source edit", () => {
    const state = createCodingDisciplineState();
    observeToolResultsForDiscipline(state, [
      {
        callId: "1",
        toolName: "edit_patch",
        ok: true,
        content: "ok",
        durationMs: 1,
        fileDiffs: [{ path: "src/a.ts", diff: "@@" }],
      },
    ]);
    expect(
      shouldInjectPreFinishVerificationNudge({
        enabled: true,
        state,
        turn: 2,
        maxTurns: 6,
        toolCallCount: 0,
      }),
    ).toBe(true);

    state.preFinishNudgeInjectedForEditCycle = true;
    expect(
      shouldInjectPreFinishVerificationNudge({
        enabled: true,
        state,
        turn: 3,
        maxTurns: 6,
        toolCallCount: 0,
      }),
    ).toBe(false);

    // New source edit opens a fresh cycle.
    observeToolResultsForDiscipline(state, [
      {
        callId: "2",
        toolName: "edit_patch",
        ok: true,
        content: "ok",
        durationMs: 1,
        fileDiffs: [{ path: "src/a.ts", diff: "@@2" }],
      },
    ]);
    expect(state.preFinishNudgeInjectedForEditCycle).toBe(false);
    expect(
      shouldInjectPreFinishVerificationNudge({
        enabled: true,
        state,
        turn: 4,
        maxTurns: 6,
        toolCallCount: 0,
      }),
    ).toBe(true);

    // Verification clears the gate.
    observeToolResultsForDiscipline(state, [
      {
        callId: "3",
        toolName: "run_diagnostics",
        ok: true,
        content: "ok",
        durationMs: 1,
      },
    ]);
    expect(state.verifiedAfterLastSourceEdit).toBe(true);
    expect(
      shouldInjectPreFinishVerificationNudge({
        enabled: true,
        state,
        turn: 5,
        maxTurns: 6,
        toolCallCount: 0,
      }),
    ).toBe(false);
  });
});

describe("resolveCodingDiscipline", () => {
  it("defaults on with builtins and can be disabled", () => {
    expect(resolveCodingDiscipline({ includeBuiltins: true }).enabled).toBe(
      true,
    );
    expect(
      resolveCodingDiscipline({
        includeBuiltins: true,
        codingDiscipline: false,
      }).enabled,
    ).toBe(false);
    expect(
      resolveCodingDiscipline({ includeBuiltins: false }).enabled,
    ).toBe(false);
  });
});
