/**
 * StuckLoopDetector — live-wiring alias over AG-08 StuckLoopBreaker.
 */

import {
  createStuckLoopBreaker,
  StuckLoopBreaker,
} from "../watchdog/stuck-loop-breaker.js";
import type {
  StuckLoopBreakerOptions,
  StuckLoopIntervention,
  ToolCallObservation,
} from "../watchdog/types.js";

/**
 * Detects repeating identical failing tool calls and oscillating edits.
 * First intervention injects a structured recovery/replan hint; subsequent
 * stuck signals halt with an explicit stuck_loop diagnostic.
 */
export class StuckLoopDetector {
  private readonly breaker: StuckLoopBreaker;

  constructor(options: StuckLoopBreakerOptions = {}) {
    this.breaker = createStuckLoopBreaker(options);
  }

  observe(observation: ToolCallObservation): StuckLoopIntervention {
    return this.breaker.observe(observation);
  }

  reset(): void {
    this.breaker.reset();
  }

  getReflectionCount(): number {
    return this.breaker.getReflectionCount();
  }

  getObservationCount(): number {
    return this.breaker.getObservationCount();
  }
}

export function createStuckLoopDetector(
  options?: StuckLoopBreakerOptions,
): StuckLoopDetector {
  return new StuckLoopDetector(options);
}
