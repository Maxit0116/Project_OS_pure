/**
 * X4-D — Adapter health circuit breaker + DualEngineRoutingPolicy failover.
 * Fully offline / deterministic (fake which + fake clock; no API keys).
 */
import { describe, expect, it } from "vitest";

import {
  AdapterHealthProber,
  classifyRunFailure,
  toCodingEngineId,
  toDualEngineId,
} from "../adapter-health.js";
import {
  DualEngineFailoverOrchestrator,
  formatHandoffPromptPrefix,
} from "../dual-engine-failover.js";
import type { RuntimeRunResult } from "../types.js";

function okResult(): RuntimeRunResult {
  return {
    ok: true,
    cancelled: false,
    timedOut: false,
    exitCode: 0,
    events: [],
  };
}

function timeoutResult(): RuntimeRunResult {
  return {
    ok: false,
    cancelled: false,
    timedOut: true,
    exitCode: null,
    events: [],
    errorMessage: "wall-clock timeout",
    hangDiagnostics: {
      runner: "claude",
      lastStartedTest: null,
      unfinishedTest: null,
      passedCount: null,
      failedCount: null,
      rootCauseHint: "no stdout for 30s",
      diagnosticBlock: "stalled",
      elapsedMs: 30_000,
      command: "claude",
    },
  };
}

function crashResult(): RuntimeRunResult {
  return {
    ok: false,
    cancelled: false,
    timedOut: false,
    exitCode: 1,
    events: [],
    errorMessage: "process exited 1",
  };
}

describe("engine id mapping", () => {
  it("maps coding ↔ dual-engine ids", () => {
    expect(toDualEngineId("codex")).toBe("codex-cli");
    expect(toDualEngineId("codex-cli")).toBe("codex-cli");
    expect(toDualEngineId("builtin-tool-loop")).toBe("native-loop");
    expect(toDualEngineId("claude-code")).toBe("claude-code");
    expect(toDualEngineId("grok-build")).toBeUndefined();
    expect(toCodingEngineId("codex-cli")).toBe("codex");
    expect(toCodingEngineId("native-loop")).toBe("builtin-tool-loop");
  });
});

describe("classifyRunFailure", () => {
  it("classifies timeout / stall / crash / success", () => {
    expect(classifyRunFailure(okResult())).toBeUndefined();
    expect(classifyRunFailure(timeoutResult())).toBe("stall");
    expect(
      classifyRunFailure({
        ok: false,
        cancelled: false,
        timedOut: true,
        exitCode: null,
      }),
    ).toBe("timeout");
    expect(classifyRunFailure(crashResult())).toBe("crash");
    expect(
      classifyRunFailure({
        ok: false,
        cancelled: false,
        timedOut: false,
        exitCode: null,
        errorMessage: "spawn ENOENT claude",
      }),
    ).toBe("spawn_error");
  });
});

describe("AdapterHealthProber circuit breaker", () => {
  it("opens the circuit after repeated recent failures and recovers with time", () => {
    let now = 1_000;
    const which = (command: string) =>
      command === "claude" || command === "codex" || command === "acp-agent"
        ? `/bin/${command}`
        : undefined;
    const prober = new AdapterHealthProber({
      which,
      now: () => now,
      failureWindowMs: 10_000,
      openAfterFailures: 2,
    });

    const before = prober.probe("claude-code");
    expect(before.available).toBe(true);
    expect(before.circuitOpen).toBe(false);
    expect(before.health).toBe(1);

    prober.recordFailure("claude-code", "timeout");
    expect(prober.probe("claude-code").health).toBe(0.5);
    expect(prober.probe("claude-code").circuitOpen).toBe(false);

    prober.recordFailure("claude-code", "crash");
    const open = prober.probe("claude-code");
    expect(open.circuitOpen).toBe(true);
    expect(open.available).toBe(false);
    expect(open.health).toBe(0);
    expect(open.detail).toMatch(/circuit open/i);

    // native-loop stays healthy; codex unaffected.
    expect(prober.probe("native-loop").available).toBe(true);
    expect(prober.probe("codex-cli").circuitOpen).toBe(false);

    // Window expiry restores availability.
    now += 11_000;
    const recovered = prober.probe("claude-code");
    expect(recovered.circuitOpen).toBe(false);
    expect(recovered.available).toBe(true);
    expect(recovered.health).toBe(1);
  });

  it("marks missing binaries unavailable without opening the circuit", () => {
    const prober = new AdapterHealthProber({
      which: () => undefined,
    });
    const snap = prober.probe("codex-cli");
    expect(snap.available).toBe(false);
    expect(snap.circuitOpen).toBe(false);
    expect(snap.probe?.available).toBe(false);
  });
});

describe("DualEngineFailoverOrchestrator", () => {
  it("selects a healthy primary CLI when available", () => {
    const orch = new DualEngineFailoverOrchestrator({
      which: (command) =>
        command === "claude" || command === "codex"
          ? `/usr/bin/${command}`
          : undefined,
    });
    const selection = orch.selectPrimary({
      estimatedFileCount: 5,
      languageCount: 2,
    });
    expect(selection.engine).toBe("claude-code");
    expect(["polyglot_cli", "multi_file_cli", "healthiest_standby"]).toContain(
      selection.reason,
    );
  });

  it("fails over to a healthy standby with a handoff brief on timeout/stall", () => {
    const orch = new DualEngineFailoverOrchestrator({
      which: (command) =>
        command === "claude" || command === "codex"
          ? `/usr/bin/${command}`
          : undefined,
    });

    const evaluated = orch.afterPrimaryRun({
      currentEngine: "claude-code",
      result: {
        ...timeoutResult(),
        sessionId: "sess_primary",
      },
      context: "finish the auth refactor",
    });

    expect(evaluated.ok).toBe(false);
    expect(evaluated.shouldRerunOnStandby).toBe(true);
    expect(evaluated.failover.decision.shouldFailover).toBe(true);
    expect(evaluated.failover.decision.nextEngine).toBe("codex-cli");
    expect(evaluated.failover.handoff).toMatchObject({
      from: "claude-code",
      to: "codex-cli",
      trigger: "stall",
      failureKind: "stall",
    });
    expect(evaluated.failover.handoff?.brief).toContain("from=claude-code");
    expect(evaluated.failover.handoff?.brief).toContain("to=codex-cli");
    expect(evaluated.failover.handoff?.brief).toContain("session_id=sess_primary");
    expect(evaluated.failover.handoff?.preserve).toContain("goal");

    const prefix = formatHandoffPromptPrefix(evaluated.failover.handoff!);
    expect(prefix).toMatch(/dual-engine failover handoff/);
    expect(prefix).toMatch(/finish the auth refactor/);
  });

  it("falls back to native-loop when no CLI standby remains healthy", () => {
    const orch = new DualEngineFailoverOrchestrator({
      which: (command) => (command === "claude" ? "/usr/bin/claude" : undefined),
      openAfterFailures: 1,
    });

    // Knock out claude via crash → only native-loop left.
    const evaluated = orch.afterPrimaryRun({
      currentEngine: "claude-code",
      result: crashResult(),
    });

    expect(evaluated.shouldRerunOnStandby).toBe(true);
    expect(evaluated.failover.decision.nextEngine).toBe("native-loop");
    expect(evaluated.failover.handoff?.to).toBe("native-loop");
    expect(evaluated.failover.handoff?.trigger).toMatch(/crash|circuit_open/);
  });

  it("does not failover on a healthy successful run", () => {
    const orch = new DualEngineFailoverOrchestrator({
      which: (command) =>
        command === "claude" ? "/usr/bin/claude" : undefined,
    });
    const evaluated = orch.afterPrimaryRun({
      currentEngine: "claude-code",
      result: okResult(),
    });
    expect(evaluated.ok).toBe(true);
    expect(evaluated.shouldRerunOnStandby).toBe(false);
    expect(evaluated.failover.decision.shouldFailover).toBe(false);
    expect(evaluated.failover.decision.reason).toBe("healthy");
  });
});
