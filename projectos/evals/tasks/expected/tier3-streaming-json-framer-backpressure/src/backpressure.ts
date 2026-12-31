import type { BackpressureConfig } from "./types.ts";

export type BackpressureGate = {
  enqueue(): void;
  dequeue(): void;
  size(): number;
  paused(): boolean;
  shouldPause(): boolean;
  shouldResume(): boolean;
};

export function createBackpressure(config: BackpressureConfig): BackpressureGate {
  let size = 0;
  let paused = false;
  return {
    enqueue() {
      size += 1;
      if (size >= config.highWater) paused = true;
    },
    dequeue() {
      size = Math.max(0, size - 1);
      if (paused && size <= config.lowWater) paused = false;
    },
    size: () => size,
    paused: () => paused,
    shouldPause: () => paused,
    shouldResume: () => !paused,
  };
}
