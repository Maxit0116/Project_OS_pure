import { checkpointFaultScenario } from "./checkpoint-fault.js";
import { hungSubprocessScenario } from "./hung-subprocess.js";
import { longHorizonEnduranceScenario } from "./long-horizon.js";
import { stuckLoopScenario } from "./stuck-loop.js";
import { worktreeIsolationScenario } from "./worktree-isolation.js";
import type { StressScenario } from "../types.js";

/** Full AG-13 stress / endurance scenario catalog (kept off the default CI suite). */
export const STRESS_SCENARIOS: readonly StressScenario[] = [
  longHorizonEnduranceScenario,
  checkpointFaultScenario,
  stuckLoopScenario,
  hungSubprocessScenario,
  worktreeIsolationScenario,
];

export {
  longHorizonEnduranceScenario,
  checkpointFaultScenario,
  stuckLoopScenario,
  hungSubprocessScenario,
  worktreeIsolationScenario,
};

export function getStressScenario(id: string): StressScenario {
  const found = STRESS_SCENARIOS.find((s) => s.id === id);
  if (!found) throw new Error(`Unknown stress scenario: ${id}`);
  return found;
}
