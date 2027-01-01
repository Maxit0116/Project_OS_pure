/**
 * X5-A Fix 3 — Repeated-failure bash anti-thrash circuit breaker.
 *
 * Same failing test command 2× with no intervening source edit → hard-block
 * the next retry. Same failing signature 3× in a row → hard-block. Cap total
 * failing-test escalations so tasks cannot burn 10 breaker trips to max_turns.
 */

import { describe, expect, it } from "vitest";

import {
  createDeadEndCircuitBreaker,
  normalizeBashCommand,
} from "../watchdog/dead-end-circuit-breaker.js";

describe("X5-A normalizeBashCommand", () => {
  it("collapses whitespace and strips quotes", () => {
    expect(normalizeBashCommand(` node  --test  "test.ts" `)).toBe(
      "node --test test.ts",
    );
  });
});

describe("X5-A failing-command anti-thrash", () => {
  it("hard-blocks the next identical failing command after 2 consecutive no-edit failures", () => {
    const breaker = createDeadEndCircuitBreaker({
      failingCommandHardBlockThreshold: 2,
      failingSignatureHardBlockThreshold: 99,
      maxFailingTestEscalations: 5,
      repetitiveBashThreshold: 99,
    });
    const args = { command: "node --test test/verify.ts" };
    const fail = (turn: number) =>
      breaker.observeBashResult({
        toolName: "bash",
        arguments: args,
        ok: false,
        isError: true,
        content: `AssertionError: expected 1 to equal 2 (turn ${turn})`,
        turn,
      });

    expect(fail(1)).toBeNull();
    expect(fail(2)).toBeNull();
    expect(breaker.getConsecutiveSameFailingCommand()).toBe(2);

    const blocked = breaker.maybeBlockBash({
      toolName: "bash",
      arguments: args,
    });
    expect(blocked).not.toBeNull();
    expect(blocked?.reason).toBe("repeated_failing_command");
    expect(blocked?.content).toMatch(/Inspect the failing assertion/i);
    expect(blocked?.content).toMatch(/do not re-run/i);

    // Observing the hard-block counts toward the escalation cap.
    const pivot = breaker.observeBashResult({
      toolName: "bash",
      arguments: args,
      ok: false,
      isError: true,
      content: blocked!.content,
      turn: 3,
      blocked: true,
    });
    expect(pivot?.kind).toBe("hard_block");
    expect(breaker.getFailingTestEscalations()).toBeGreaterThanOrEqual(1);
  });

  it("resets the command streak after an intervening source edit", () => {
    const breaker = createDeadEndCircuitBreaker({
      failingCommandHardBlockThreshold: 2,
      failingSignatureHardBlockThreshold: 99,
      repetitiveBashThreshold: 99,
    });
    const args = { command: "npm test" };
    breaker.observeBashResult({
      toolName: "bash",
      arguments: args,
      ok: false,
      isError: true,
      content: "FAIL suite A",
      turn: 1,
    });
    breaker.observeBashResult({
      toolName: "bash",
      arguments: args,
      ok: false,
      isError: true,
      content: "FAIL suite A",
      turn: 2,
    });
    expect(
      breaker.maybeBlockBash({ toolName: "bash", arguments: args }),
    ).not.toBeNull();

    breaker.observeEditResult({
      toolName: "edit_file",
      arguments: { path: "src/a.ts", old_string: "1", new_string: "2" },
      ok: true,
    });
    expect(
      breaker.maybeBlockBash({ toolName: "bash", arguments: args }),
    ).toBeNull();
    expect(breaker.getConsecutiveSameFailingCommand()).toBe(0);
  });
});

describe("X5-A failing-signature anti-thrash", () => {
  it("hard-blocks after the same failing signature appears 3 times in a row", () => {
    const breaker = createDeadEndCircuitBreaker({
      failingCommandHardBlockThreshold: 99,
      failingSignatureHardBlockThreshold: 3,
      maxFailingTestEscalations: 5,
      repetitiveBashThreshold: 99,
    });
    const identical =
      "not ok 1 - locks\n  AssertionError: expected deadlock\n";

    for (let i = 1; i <= 3; i += 1) {
      // Slightly different commands so the command-streak rule does not fire.
      breaker.observeBashResult({
        toolName: "bash",
        arguments: { command: `node --test test/lock${i}.ts` },
        ok: false,
        isError: true,
        content: identical,
        turn: i,
      });
      // Intervening edits between attempts (signature streak still climbs).
      if (i < 3) {
        breaker.observeEditResult({
          toolName: "edit_file",
          arguments: {
            path: "src/pool.ts",
            old_string: `v${i}`,
            new_string: `v${i + 1}`,
          },
          ok: true,
        });
      }
    }

    expect(breaker.getConsecutiveSameFailingSignature()).toBe(3);
    const blocked = breaker.maybeBlockBash({
      toolName: "bash",
      arguments: { command: "node --test test/lock4.ts" },
    });
    expect(blocked).not.toBeNull();
    expect(blocked?.reason).toBe("repeated_failing_signature");
    expect(blocked?.content).toMatch(/identical failing test signature/i);
  });
});

describe("X5-A failing-test escalation cap", () => {
  it("latches a hard stop before 10 escalations can burn max_turns", () => {
    const breaker = createDeadEndCircuitBreaker({
      failingCommandHardBlockThreshold: 2,
      failingSignatureHardBlockThreshold: 99,
      maxFailingTestEscalations: 3,
      repetitiveBashThreshold: 99,
    });

    for (let cycle = 0; cycle < 3; cycle += 1) {
      const args = { command: `node --test cycle-${cycle}.ts` };
      breaker.observeBashResult({
        toolName: "bash",
        arguments: args,
        ok: false,
        isError: true,
        content: `FAIL cycle ${cycle} unique-${cycle}`,
        turn: cycle * 3 + 1,
      });
      breaker.observeBashResult({
        toolName: "bash",
        arguments: args,
        ok: false,
        isError: true,
        content: `FAIL cycle ${cycle} unique-${cycle}`,
        turn: cycle * 3 + 2,
      });
      const blocked = breaker.maybeBlockBash({
        toolName: "bash",
        arguments: args,
      });
      expect(blocked).not.toBeNull();
      breaker.observeBashResult({
        toolName: "bash",
        arguments: args,
        ok: false,
        isError: true,
        content: blocked!.content,
        turn: cycle * 3 + 3,
        blocked: true,
      });
      // Allow a different command after a source edit for the next cycle.
      breaker.observeEditResult({
        toolName: "edit_file",
        arguments: {
          path: "src/a.ts",
          old_string: `c${cycle}`,
          new_string: `c${cycle + 1}`,
        },
        ok: true,
      });
    }

    expect(breaker.getFailingTestEscalations()).toBeGreaterThanOrEqual(3);
    expect(breaker.isFailingTestEscalationCapHit()).toBe(true);
    const capped = breaker.maybeBlockBash({
      toolName: "bash",
      arguments: { command: "node --test anything.ts" },
    });
    expect(capped?.reason).toBe("failing_test_escalation_cap");
    expect(capped?.content).toMatch(/escalation cap/i);
  });
});
