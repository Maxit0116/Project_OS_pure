/**
 * AG-13 hung-subprocess adversarial scenario.
 *
 * Spawns a silent hung child process tree and verifies SubprocessWatchdog
 * (runWatchedProcess) kills the process group within a bounded wall-clock /
 * idle timeout with zero lingering PIDs.
 */

import {
  listProcessGroupPids,
  pidAlive,
  runWatchedProcess,
} from "../../../services/agent-tool-loop/watchdog/index.js";
import type { StressScenario, StressScenarioResult } from "../types.js";

const isPosix = process.platform !== "win32";
const WALL_MS = 500;
const IDLE_MS = 30_000;
const GRACE_MS = 250;
const BOUND_MS = 5_000;

export const hungSubprocessScenario: StressScenario = {
  id: "stress-hung-subprocess-watchdog",
  name: "Hung child process group killed by SubprocessWatchdog",
  category: "adversarial",
  timeoutMs: 15_000,
  async run(signal?: AbortSignal): Promise<StressScenarioResult> {
    const started = Date.now();
    const reasons: string[] = [];

    if (!isPosix) {
      return {
        scenarioId: "stress-hung-subprocess-watchdog",
        name: hungSubprocessScenario.name,
        category: "adversarial",
        passed: true,
        durationMs: Math.max(1, Date.now() - started),
        reasons: [],
        failureTaxonomy: null,
        metrics: { steps: 0, lingeringPids: 0, skipped: true },
        notes: "skipped on non-POSIX platform",
      };
    }

    try {
      if (signal?.aborted) {
        return fail(started, ["Aborted before start"]);
      }

      const result = await runWatchedProcess({
        command: "bash",
        args: ["-c", "sleep 120 & sleep 120 & while true; do :; done"],
        mode: "foreground",
        wallClockTimeoutMs: WALL_MS,
        idleTimeoutMs: IDLE_MS,
        gracePeriodMs: GRACE_MS,
        ...(signal ? { signal } : {}),
      });

      const elapsed = Date.now() - started;
      if (elapsed > BOUND_MS) {
        reasons.push(`watchdog exceeded bound: ${elapsed}ms > ${BOUND_MS}ms`);
      }
      if (result.reason !== "wall_clock" && result.reason !== "idle" && result.reason !== "abort") {
        reasons.push(`unexpected stop reason: ${result.reason}`);
      }
      if (!result.timedOut && result.reason === "exit") {
        reasons.push("hung process exited cleanly instead of being killed");
      }
      if (result.processCleanup !== "process-group") {
        reasons.push(`expected process-group cleanup, got ${result.processCleanup}`);
      }
      if ((result.lingeringPids ?? []).length > 0) {
        reasons.push(`lingering PIDs: ${result.lingeringPids?.join(",")}`);
      }
      if (result.pid !== undefined) {
        // Brief settle for kernel reaping.
        await new Promise((r) => setTimeout(r, 100));
        if (pidAlive(result.pid)) {
          reasons.push(`leader pid ${result.pid} still alive`);
        }
        const group = listProcessGroupPids(result.pid);
        if (group.length > 0) {
          reasons.push(`process group still has PIDs: ${group.join(",")}`);
        }
      } else {
        reasons.push("missing leader pid on watchdog result");
      }

      const passed = reasons.length === 0;
      return {
        scenarioId: "stress-hung-subprocess-watchdog",
        name: hungSubprocessScenario.name,
        category: "adversarial",
        passed,
        durationMs: Math.max(1, elapsed),
        reasons,
        failureTaxonomy: passed ? null : "timeout_or_hang",
        metrics: {
          steps: 1,
          lingeringPids: result.lingeringPids?.length ?? 0,
          wallClockTimeoutMs: WALL_MS,
          stopReason: result.reason,
          processCleanup: result.processCleanup ?? "unknown",
        },
        notes: `reason=${result.reason}; pid=${result.pid ?? "n/a"}`,
      };
    } catch (err) {
      return fail(started, [err instanceof Error ? err.message : String(err)]);
    }
  },
};

function fail(started: number, reasons: string[]): StressScenarioResult {
  return {
    scenarioId: "stress-hung-subprocess-watchdog",
    name: hungSubprocessScenario.name,
    category: "adversarial",
    passed: false,
    durationMs: Math.max(1, Date.now() - started),
    reasons,
    failureTaxonomy: "timeout_or_hang",
    metrics: { steps: 0, lingeringPids: -1 },
  };
}
