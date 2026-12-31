/**
 * V21 Path #4 — Independent Clean-Context SPEC/Contract Verifier unit tests.
 */
import { describe, expect, it } from "vitest";

import type { VerificationReport } from "./types.js";
import {
  SPEC_VERIFIER_SYSTEM_PROMPT,
  buildSpecVerifierMessages,
  buildSpecVerifierRepairPrompt,
  parseSpecVerifierVerdict,
  runSpecVerifier,
  shouldRunSpecVerifier,
} from "./spec-verifier.js";

function sampleReport(
  overrides: Partial<VerificationReport> = {},
): VerificationReport {
  return {
    passed: true,
    testsSkipped: true,
    typecheckErrors: [],
    testFailures: [],
    diffSummary: {
      changedFiles: ["server.mjs"],
      unifiedDiff: [
        "--- a/server.mjs",
        "+++ b/server.mjs",
        "@@ -1,5 +1,8 @@",
        "+// nextCursor incorrectly set to the *next* item id",
        '+const nextCursor = items.length ? items[items.length - 1].id === "item-03" ? "item-04" : items[items.length - 1].id : null;',
        '+// effectively: nextCursor = "item-04" after page of item-01..03',
      ].join("\n"),
      truncated: false,
      source: "workspace_fallback",
    },
    durationMs: 12,
    notes: ["js syntax check: node --check on 1 changed runtime file(s)"],
    ...overrides,
  };
}

describe("shouldRunSpecVerifier", () => {
  it("runs only for testless source-edit completion attempts", () => {
    expect(
      shouldRunSpecVerifier({
        enabled: true,
        testsSkipped: true,
        sourceEdited: true,
        alreadyUsed: false,
        turn: 3,
        maxTurns: 8,
        toolCallCount: 0,
      }),
    ).toBe(true);
  });

  it("skips when unit tests already ran (large-repo / zero extra cost)", () => {
    expect(
      shouldRunSpecVerifier({
        enabled: true,
        testsSkipped: false,
        sourceEdited: true,
        alreadyUsed: false,
        turn: 3,
        maxTurns: 8,
        toolCallCount: 0,
      }),
    ).toBe(false);
  });

  it("never loops more than once", () => {
    expect(
      shouldRunSpecVerifier({
        enabled: true,
        testsSkipped: true,
        sourceEdited: true,
        alreadyUsed: true,
        turn: 4,
        maxTurns: 8,
        toolCallCount: 0,
      }),
    ).toBe(false);
  });

  it("V23: fires early after dead-end breaker even with tool calls this turn", () => {
    expect(
      shouldRunSpecVerifier({
        enabled: true,
        testsSkipped: true,
        sourceEdited: true,
        alreadyUsed: false,
        turn: 2,
        maxTurns: 12,
        toolCallCount: 3,
        deadEndBreakerTriggers: 1,
      }),
    ).toBe(true);
  });

  it("V23: fires on pre-exhaustion (remaining turns ≤ 4) while still tooling", () => {
    expect(
      shouldRunSpecVerifier({
        enabled: true,
        testsSkipped: true,
        sourceEdited: true,
        alreadyUsed: false,
        turn: 8,
        maxTurns: 12,
        toolCallCount: 2,
      }),
    ).toBe(true);
    // Remaining = 5 → too early for pre-exhaustion without breaker.
    expect(
      shouldRunSpecVerifier({
        enabled: true,
        testsSkipped: true,
        sourceEdited: true,
        alreadyUsed: false,
        turn: 7,
        maxTurns: 12,
        toolCallCount: 2,
      }),
    ).toBe(false);
  });

  it("V23: mid-loop rescue still skips when unit tests already ran", () => {
    expect(
      shouldRunSpecVerifier({
        enabled: true,
        testsSkipped: false,
        sourceEdited: true,
        alreadyUsed: false,
        turn: 10,
        maxTurns: 12,
        toolCallCount: 1,
        deadEndBreakerTriggers: 2,
      }),
    ).toBe(false);
  });
});

describe("parseSpecVerifierVerdict", () => {
  it("parses PASS", () => {
    expect(parseSpecVerifierVerdict("PASS")).toEqual({
      verdict: "pass",
      violations: [],
    });
  });

  it("parses FAIL with concrete nextCursor violation", () => {
    const parsed = parseSpecVerifierVerdict(
      'FAIL: page-1 nextCursor expected "item-03" (last item id) but diff returns "item-04"',
    );
    expect(parsed.verdict).toBe("fail");
    expect(parsed.violations[0]).toMatch(/nextCursor.*item-03.*item-04/i);
  });

  it("no-ops unparseable mock output (offline ScriptedModel safe)", () => {
    const parsed = parseSpecVerifierVerdict("verified e2e");
    expect(parsed.verdict).toBe("pass");
    expect(parsed.skipped).toBe(true);
  });
});

describe("buildSpecVerifierMessages", () => {
  it("contains ONLY SPEC + diff + last verification — zero coding history", () => {
    const report = sampleReport();
    const messages = buildSpecVerifierMessages({
      taskRequirements:
        'Fix cursor pagination: nextCursor must be the last item id on the page (e.g. "item-03"), not the next page\'s first id.',
      diffSummary: report.diffSummary,
      report,
      lastVerificationOutput: "probe items: 8 8",
    });
    expect(messages).toHaveLength(2);
    expect(messages[0]?.content).toBe(SPEC_VERIFIER_SYSTEM_PROMPT);
    const user = String(messages[1]?.content);
    expect(user).toContain("## Task SPEC / contract");
    expect(user).toContain("nextCursor must be the last item id");
    expect(user).toContain("## Diff");
    expect(user).toContain("item-04");
    expect(user).toContain("## Agent last verification output");
    expect(user).toContain("probe items: 8 8");
    expect(user).not.toMatch(/tool_call|previous turn|assistant said/i);
  });
});

describe("V22 schema / payload preservation", () => {
  it("system prompt requires flagging unrequested extra JSON keys", () => {
    expect(SPEC_VERIFIER_SYSTEM_PROMPT).toMatch(/Schema \/ payload preservation/i);
    expect(SPEC_VERIFIER_SYSTEM_PROMPT).toMatch(/unrequested EXTRA JSON keys/i);
    expect(SPEC_VERIFIER_SYSTEM_PROMPT).toMatch(/"ts"/);
    expect(SPEC_VERIFIER_SYSTEM_PROMPT).toMatch(/event: ready/);
  });

  it("repair prompt reminds agents not to invent extra payload fields", () => {
    const repair = buildSpecVerifierRepairPrompt({
      verdict: "fail",
      violations: [
        'GET /health added unrequested key "ts" to {"ok":true}',
      ],
      durationMs: 1,
    });
    expect(repair).toMatch(/Preserve existing endpoint payload schemas/);
    expect(repair).toMatch(/do not add "ts"/);
  });

  it("catches invented SSE/health payload keys via injectable reviewer", async () => {
    const report = sampleReport({
      diffSummary: {
        changedFiles: ["server.mjs"],
        unifiedDiff: [
          "--- a/server.mjs",
          "+++ b/server.mjs",
          "@@ -1,3 +1,4 @@",
          '-writeSse(res, "ready", { ok: true });',
          '+writeSse(res, "ready", { ok: true, ts: Date.now() });',
        ].join("\n"),
        truncated: false,
        source: "workspace_fallback",
      },
    });
    const result = await runSpecVerifier(
      {
        taskRequirements:
          'SSE must emit event: ready\\ndata: {"ok":true} with no extra JSON keys.',
        diffSummary: report.diffSummary,
        report,
      },
      {
        specReviewer: () => ({
          verdict: "fail",
          violations: [
            'SSE ready frame added unrequested key "ts" — expected {"ok":true}',
          ],
          durationMs: 1,
        }),
      },
    );
    expect(result.verdict).toBe("fail");
    expect(result.violations[0]).toMatch(/ts/);
  });
});

describe("runSpecVerifier", () => {
  it("catches nextCursor off-by-one via injectable specReviewer", async () => {
    const report = sampleReport();
    const result = await runSpecVerifier(
      {
        taskRequirements:
          'Pagination: nextCursor for limit=3 must be "item-03" (last item on page), not "item-04".',
        diffSummary: report.diffSummary,
        report,
        lastVerificationOutput: "8 8",
      },
      {
        specReviewer: () => ({
          verdict: "fail",
          violations: [
            'page-1 — key "nextCursor": expected "item-03", got "item-04"',
          ],
          durationMs: 1,
        }),
      },
    );
    expect(result.verdict).toBe("fail");
    expect(result.violations[0]).toMatch(/nextCursor.*item-03.*item-04/);
    const repair = buildSpecVerifierRepairPrompt(result);
    expect(repair).toMatch(/SPEC\/contract verifier FAIL/);
    expect(repair).toContain("item-03");
  });

  it("gracefully no-ops without a live LLM / reviewer", async () => {
    const report = sampleReport();
    const result = await runSpecVerifier({
      taskRequirements: "anything",
      diffSummary: report.diffSummary,
      report,
    });
    expect(result.verdict).toBe("pass");
    expect(result.skipped).toBe(true);
  });
});
