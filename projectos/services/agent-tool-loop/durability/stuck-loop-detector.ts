/**
 * V7-1 thin re-export — canonical stuck-loop breaker lives in `watchdog/`.
 *
 * `StuckLoopDetector` is an alias of `StuckLoopBreaker` so live-wiring callers
 * and historical durability imports keep working against one implementation.
 */

export {
  StuckLoopBreaker as StuckLoopDetector,
  createStuckLoopBreaker as createStuckLoopDetector,
  StuckLoopBreaker,
  createStuckLoopBreaker,
  fingerprintToolObservation,
  normalizeText,
} from "../watchdog/stuck-loop-breaker.js";
