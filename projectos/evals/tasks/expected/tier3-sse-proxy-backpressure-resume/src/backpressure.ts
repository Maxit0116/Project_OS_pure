import type { ProxyOptions } from "./types.ts";

export type BackpressureController = {
  enqueue(): void;
  dequeue(): void;
  shouldPause(): boolean;
  shouldResume(): boolean;
  size(): number;
  paused(): boolean;
};

export function createBackpressure(
  options: ProxyOptions,
): BackpressureController {
  let size = 0;
  let paused = false;

  return {
    enqueue() {
      size += 1;
      if (size >= options.highWater) paused = true;
    },
    dequeue() {
      if (size > 0) size -= 1;
      if (paused && size <= options.lowWater) paused = false;
    },
    shouldPause: () => paused,
    shouldResume: () => !paused,
    size: () => size,
    paused: () => paused,
  };
}
