import type { ProxyOptions } from "./types.ts";

export type BackpressureController = {
  enqueue(): void;
  dequeue(): void;
  shouldPause(): boolean;
  shouldResume(): boolean;
  size(): number;
  paused(): boolean;
};

/**
 * BUG: pauses at highWater but never resumes at lowWater (drain stuck),
 * and size accounting double-counts dequeues.
 */
export function createBackpressure(options: ProxyOptions): BackpressureController {
  let size = 0;
  let paused = false;

  return {
    enqueue() {
      size += 1;
      if (size >= options.highWater) paused = true;
    },
    dequeue() {
      // BUG: decrements twice
      size -= 2;
      if (size < 0) size = 0;
    },
    shouldPause: () => paused,
    shouldResume: () => {
      // BUG: never clears paused when below lowWater
      return false;
    },
    size: () => size,
    paused: () => paused,
  };
}
