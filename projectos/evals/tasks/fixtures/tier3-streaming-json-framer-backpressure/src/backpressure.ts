import type { BackpressureConfig } from "./types.ts";

export type BackpressureGate = {
  enqueue(): void;
  dequeue(): void;
  size(): number;
  paused(): boolean;
  shouldPause(): boolean;
  shouldResume(): boolean;
};

/**
 * BUG: never transitions paused / never clears pause after drain.
 */
export function createBackpressure(config: BackpressureConfig): BackpressureGate {
  let size = 0;
  let paused = false;
  return {
    enqueue() {
      size += 1;
      // BUG: ignore highWater
      void config;
    },
    dequeue() {
      size = Math.max(0, size - 1);
      // BUG: never resumes
    },
    size: () => size,
    paused: () => paused,
    shouldPause: () => paused,
    shouldResume: () => !paused,
  };
}
