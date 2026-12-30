/**
 * AG-13 Long-Horizon, Fault-Injection & Parallel Stress Benchmarks.
 */

export type {
  StressScenario,
  StressScenarioCategory,
  StressScenarioMetrics,
  StressScenarioResult,
} from "./types.js";
export { stressCategoryToEval } from "./types.js";

export {
  STRESS_SCENARIOS,
  getStressScenario,
  longHorizonEnduranceScenario,
  checkpointFaultScenario,
  stuckLoopScenario,
  hungSubprocessScenario,
  worktreeIsolationScenario,
} from "./scenarios/index.js";

export { runStressSuite, listStressScenarioIds } from "./runner.js";
export type { RunStressSuiteResult } from "./runner.js";
