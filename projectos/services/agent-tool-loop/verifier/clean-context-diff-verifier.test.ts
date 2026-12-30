import { describe, expect, it } from "vitest";

import type {
  AgentModelTurnRequest,
  AgentModelTurnResponse,
  AgentToolLoopModel,
} from "../types.js";
import {
  CLEAN_CONTEXT_SYSTEM_PROMPT,
  CleanContextDiffVerifier,
  buildCleanContextMessages,
  buildCleanContextRepairPrompt,
  parseCleanContextVerdict,
} from "./clean-context-diff-verifier.js";
import type { VerificationReport } from "./types.js";
import { createModelTierRouter } from "../model-tiering/router.js";

function sampleReport(
  overrides: Partial<VerificationReport> = {},
): VerificationReport {
  return {
    passed: true,
    typecheckErrors: [],
    testFailures: [],
    diffSummary: {
      changedFiles: ["src/index.ts"],
      unifiedDiff:
        "--- a/src/index.ts\n+++ b/src/index.ts\n@@ -1,3 +1,3 @@\n-export { migrate } from './migrate.ts';\n+export { migrateToV2 as migrate } from './migrate.ts';\n",
      truncated: false,
      source: "git",
    },
    durationMs: 42,
    ...overrides,
  };
}

class CaptureModel implements AgentToolLoopModel {
  readonly requests: AgentModelTurnRequest[] = [];
  constructor(private readonly response: AgentModelTurnResponse) {}
  async completeTurn(
    request: AgentModelTurnRequest,
  ): Promise<AgentModelTurnResponse> {
    this.requests.push(request);
    return this.response;
  }
}

describe("buildCleanContextMessages", () => {
  it("contains ONLY task + diff + report — zero coding history", () => {
    const report = sampleReport();
    const messages = buildCleanContextMessages({
      taskRequirements:
        "Fix barrel re-export in src/index.ts so migrateToV2 is exported as migrate.",
      diffSummary: report.diffSummary,
      report,
    });

    expect(messages).toHaveLength(2);
    expect(messages[0]?.role).toBe("system");
    expect(messages[0]?.content).toBe(CLEAN_CONTEXT_SYSTEM_PROMPT);
    expect(messages[1]?.role).toBe("user");
    const user = messages[1]!.content;
    expect(user).toContain("## Task requirements");
    expect(user).toContain("Fix barrel re-export");
    expect(user).toContain("## Diff");
    expect(user).toContain("migrateToV2");
    expect(user).toContain("## VerificationReport");
    expect(user).toContain('"passed": true');

    // No prior coding-turn leakage markers.
    expect(user).not.toMatch(/tool_call|assistant said|previous turn/i);
    expect(messages.every((m) => m.role === "system" || m.role === "user")).toBe(
      true,
    );
  });
});

describe("parseCleanContextVerdict", () => {
  it("parses approve with empty repairs", () => {
    const parsed = parseCleanContextVerdict(
      '{"verdict":"approve","repairInstructions":[]}',
    );
    expect(parsed.verdict).toBe("approve");
    expect(parsed.repairInstructions).toEqual([]);
  });

  it("parses needs_repair and strips approve-path noise", () => {
    const parsed = parseCleanContextVerdict(
      '```json\n{"verdict":"needs_repair","repairInstructions":["src/index.ts: missing export of migrate from barrel"]}\n```',
    );
    expect(parsed.verdict).toBe("needs_repair");
    expect(parsed.repairInstructions[0]).toMatch(/src\/index\.ts/);
  });

  it("fails closed on unparseable output", () => {
    const parsed = parseCleanContextVerdict("looks fine to me");
    expect(parsed.verdict).toBe("needs_repair");
    expect(parsed.repairInstructions.length).toBeGreaterThan(0);
  });
});

describe("CleanContextDiffVerifier", () => {
  it("invokes the model with a brand-new message list and empty tools", async () => {
    const model = new CaptureModel({
      output: JSON.stringify({
        verdict: "needs_repair",
        repairInstructions: [
          "src/index.ts:1: barrel must re-export migrate (acceptance: Keep public exports in src/index.ts)",
        ],
      }),
      finishReason: "stop",
    });
    const router = createModelTierRouter({
      primaryModelId: "coder-primary",
      roles: { verifier: { modelId: "verifier-fast" } },
    });
    const verifier = new CleanContextDiffVerifier({ model, router });
    const report = sampleReport();
    const result = await verifier.review({
      taskRequirements:
        "Keep public exports in src/index.ts including migrate.",
      diffSummary: report.diffSummary,
      report,
    });

    expect(result.verdict).toBe("needs_repair");
    expect(result.repairInstructions[0]).toMatch(/barrel|migrate/i);
    expect(result.modelId).toBe("verifier-fast");
    expect(model.requests).toHaveLength(1);
    const req = model.requests[0]!;
    expect(req.tools).toEqual([]);
    expect(req.phase).toBe("verifier");
    expect(req.messages).toHaveLength(2);
    expect(req.messages[0]?.role).toBe("system");
    expect(req.messages[1]?.role).toBe("user");
    // Ensure coding history was not smuggled in.
    expect(req.messages.some((m) => m.role === "assistant")).toBe(false);
    expect(req.messages.some((m) => m.role === "tool")).toBe(false);

    const repair = buildCleanContextRepairPrompt(result);
    expect(repair).toContain("needs_repair");
    expect(repair).toContain("src/index.ts");
  });

  it("approves when critic says so", async () => {
    const model = new CaptureModel({
      output: '{"verdict":"approve","repairInstructions":[]}',
    });
    const verifier = new CleanContextDiffVerifier({ model });
    const report = sampleReport();
    const result = await verifier.review({
      taskRequirements: "Done.",
      diffSummary: report.diffSummary,
      report,
    });
    expect(result.verdict).toBe("approve");
    expect(result.repairInstructions).toEqual([]);
  });
});
