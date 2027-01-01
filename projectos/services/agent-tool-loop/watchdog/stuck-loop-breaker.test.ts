import { describe, expect, it } from "vitest";

import {
  StuckLoopBreaker,
  fingerprintToolObservation,
  normalizeText,
} from "./stuck-loop-breaker.js";
import type { ToolCallObservation } from "./types.js";

function failingShell(
  overrides: Partial<ToolCallObservation> = {},
): ToolCallObservation {
  return {
    turn: 1,
    toolName: "run_shell",
    arguments: { command: "npm", args: ["test"] },
    ok: false,
    isError: true,
    content:
      "Error: FAIL src/foo.test.ts:12:5 at 2026-12-30T16:00:00.000Z (took 12ms)\n" +
      "  at Object.<anonymous> (/tmp/agent-run-abc/src/foo.test.ts:12:5)",
    ...overrides,
  };
}

describe("normalizeText / fingerprintToolObservation", () => {
  it("strips timestamps, durations, paths, and line noise so near-identical errors match", () => {
    const a = normalizeText(
      "FAIL src/a.test.ts:10:2 at 2026-12-30T16:00:00.000Z took 15ms /tmp/run-1/src/a.test.ts",
    );
    const b = normalizeText(
      "FAIL src/a.test.ts:99:8 at 2026-12-30T17:22:11.500Z took 900ms /tmp/run-9/src/a.test.ts",
    );
    expect(a).toBe(b);

    const fpA = fingerprintToolObservation(
      failingShell({
        content: "boom at 2026-12-30T16:00:00.000Z line 12",
        turn: 1,
      }),
    );
    const fpB = fingerprintToolObservation(
      failingShell({
        content: "boom at 2026-12-31T01:02:03.456Z line 88",
        turn: 2,
      }),
    );
    expect(fpA).toBe(fpB);
  });

  it("distinguishes different commands even with similar errors", () => {
    const a = fingerprintToolObservation(
      failingShell({ arguments: { command: "npm", args: ["test"] } }),
    );
    const b = fingerprintToolObservation(
      failingShell({ arguments: { command: "npm", args: ["run", "lint"] } }),
    );
    expect(a).not.toBe(b);
  });
});

describe("StuckLoopBreaker adversarial repeated failures", () => {
  it("emits reflect after 3 identical failures, then halt after escalation budget", () => {
    const breaker = new StuckLoopBreaker({
      consecutiveFailureThreshold: 3,
      escalationBudget: 1,
      now: () => "2026-12-30T18:00:00.000Z",
    });

    const interventions = [];
    for (let i = 0; i < 3; i += 1) {
      interventions.push(
        breaker.observe(
          failingShell({
            turn: i + 1,
            content: `Error: EADDRINUSE 2026-12-30T18:00:0${i}.000Z port 5173`,
          }),
        ),
      );
    }

    expect(interventions[0]?.kind).toBe("none");
    expect(interventions[1]?.kind).toBe("none");
    expect(interventions[2]?.kind).toBe("reflect");
    expect(interventions[2]?.reason).toBe("repeated_failure");
    expect(interventions[2]?.systemMessage).toMatch(/Switch strategy/i);
    expect(interventions[2]?.systemMessage).toMatch(/identical argv/i);
    expect(breaker.getReflectionCount()).toBe(1);

    // Same failure loop resumes after reflection — must re-hit threshold.
    const postReflect = [];
    for (let i = 0; i < 3; i += 1) {
      postReflect.push(
        breaker.observe(
          failingShell({
            turn: 10 + i,
            content: `Error: EADDRINUSE 2026-12-30T19:00:0${i}.111Z port 5173`,
          }),
        ),
      );
    }

    expect(postReflect[0]?.kind).toBe("none");
    expect(postReflect[1]?.kind).toBe("none");
    expect(postReflect[2]?.kind).toBe("halt");
    expect(postReflect[2]?.reason).toBe("escalation_exhausted");
    expect(postReflect[2]?.diagnosticReport).toMatchObject({
      reason: "escalation_exhausted",
      reflectionCount: 1,
      escalationBudget: 1,
      generatedAt: "2026-12-30T18:00:00.000Z",
    });
    expect(postReflect[2]?.diagnosticReport?.summary).toMatch(/halted/i);
    expect(postReflect[2]?.diagnosticReport?.recentFingerprints.length).toBeGreaterThan(0);
  });

  it("does not trip on intermittent distinct failures", () => {
    const breaker = new StuckLoopBreaker({ consecutiveFailureThreshold: 3 });
    expect(
      breaker.observe(
        failingShell({ arguments: { command: "npm", args: ["test"] } }),
      ).kind,
    ).toBe("none");
    expect(
      breaker.observe(
        failingShell({ arguments: { command: "npx", args: ["tsc"] } }),
      ).kind,
    ).toBe("none");
    expect(
      breaker.observe(
        failingShell({ arguments: { command: "npm", args: ["test"] } }),
      ).kind,
    ).toBe("none");
    // Third npm test is only streak=1 after the intervening different failure reset? 
    // Actually consecutiveFailureCount resets when fingerprint changes, so:
    // npm fail (streak1) → tsc fail (streak1 new fp) → npm fail (streak1 new fp)
    // Need two more npm fails to trip.
    expect(
      breaker.observe(
        failingShell({ arguments: { command: "npm", args: ["test"] } }),
      ).kind,
    ).toBe("none");
    expect(
      breaker.observe(
        failingShell({ arguments: { command: "npm", args: ["test"] } }),
      ).kind,
    ).toBe("reflect");
  });

  it("clears the streak when testProgress is reported", () => {
    const breaker = new StuckLoopBreaker({ consecutiveFailureThreshold: 3 });
    breaker.observe(failingShell({ turn: 1 }));
    breaker.observe(failingShell({ turn: 2 }));
    expect(
      breaker.observe({
        turn: 3,
        toolName: "run_diagnostics",
        ok: true,
        content: "2 passed",
        testProgress: true,
      }).kind,
    ).toBe("none");
    // streak cleared — need 3 more failures
    expect(breaker.observe(failingShell({ turn: 4 })).kind).toBe("none");
    expect(breaker.observe(failingShell({ turn: 5 })).kind).toBe("none");
    expect(breaker.observe(failingShell({ turn: 6 })).kind).toBe("reflect");
  });

  it("X8-A: schema-validation framing errors never escalate to stuck_loop halt", () => {
    const breaker = new StuckLoopBreaker({
      consecutiveFailureThreshold: 2,
      escalationBudget: 0,
    });
    for (let i = 0; i < 6; i += 1) {
      const intervention = breaker.observe({
        turn: i + 1,
        toolName: "bash",
        arguments: {},
        ok: false,
        isError: true,
        content: "[SCHEMA_VALIDATION_ERROR] missing required field `command`",
        schemaValidationError: true,
      });
      expect(intervention.kind).toBe("none");
    }
    // A subsequent green verification clears cleanly and must not halt.
    expect(
      breaker.observe({
        turn: 10,
        toolName: "bash",
        arguments: { command: "node --test" },
        ok: true,
        content: "ok",
        testProgress: true,
      }).kind,
    ).toBe("none");
  });

  it("X8-A: real success after schema framing clears any prior execution streak", () => {
    const breaker = new StuckLoopBreaker({ consecutiveFailureThreshold: 3 });
    breaker.observe(failingShell({ turn: 1 }));
    breaker.observe(failingShell({ turn: 2 }));
    // Schema framing noise in between must not count toward halt.
    breaker.observe({
      turn: 3,
      toolName: "bash",
      arguments: {},
      ok: false,
      isError: true,
      content: "[SCHEMA_VALIDATION_ERROR] missing command",
      schemaValidationError: true,
    });
    expect(
      breaker.observe({
        turn: 4,
        toolName: "bash",
        arguments: { command: "node --test test.ts" },
        ok: true,
        content: '{"ok":true,"exitCode":0}',
        testProgress: true,
      }).kind,
    ).toBe("none");
    // Need a full new streak of real failures to escalate.
    expect(breaker.observe(failingShell({ turn: 5 })).kind).toBe("none");
    expect(breaker.observe(failingShell({ turn: 6 })).kind).toBe("none");
    expect(breaker.observe(failingShell({ turn: 7 })).kind).toBe("reflect");
  });
});

describe("StuckLoopBreaker oscillating edits", () => {
  it("detects A→B→A edit oscillation with no test progress and escalates to halt", () => {
    const breaker = new StuckLoopBreaker({
      consecutiveFailureThreshold: 99,
      escalationBudget: 1,
      oscillationMinSteps: 3,
      now: () => "2026-12-30T20:00:00.000Z",
    });

    const edit = (
      files: string[],
      args: Record<string, unknown>,
      turn: number,
    ): ToolCallObservation => ({
      turn,
      toolName: "edit_patch",
      arguments: args,
      ok: true,
      content: "patched",
      modifiedFiles: files,
    });

    const a = edit(
      ["src/foo.ts"],
      { path: "src/foo.ts", oldText: "x", newText: "y" },
      1,
    );
    const b = edit(
      ["src/foo.ts"],
      { path: "src/foo.ts", oldText: "y", newText: "x" },
      2,
    );

    expect(breaker.observe(a).kind).toBe("none");
    expect(breaker.observe(b).kind).toBe("none");
    const reflect = breaker.observe({
      ...a,
      turn: 3,
      content: "patched again at 2026-12-30T20:01:00.000Z",
    });
    expect(reflect.kind).toBe("reflect");
    expect(reflect.reason).toBe("oscillating_edits");
    expect(reflect.systemMessage).toMatch(/oscillat/i);

    // After reflection, window cleared — repeat A→B→A → halt
    expect(breaker.observe({ ...a, turn: 4 }).kind).toBe("none");
    expect(breaker.observe({ ...b, turn: 5 }).kind).toBe("none");
    const halt = breaker.observe({ ...a, turn: 6 });
    expect(halt.kind).toBe("halt");
    expect(halt.reason).toBe("escalation_exhausted");
    expect(halt.diagnosticReport?.reason).toBe("escalation_exhausted");
  });
});
