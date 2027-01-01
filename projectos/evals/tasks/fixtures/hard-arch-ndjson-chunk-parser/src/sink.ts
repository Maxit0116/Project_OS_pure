import type { Frame, SinkStats } from "./types.ts";

/**
 * BUG: never pauses (ignores highWater), so backpressure is a no-op.
 */
export class FrameSink {
  readonly highWater: number;
  #pending: Frame[] = [];
  #accepted = 0;
  #paused = false;
  #resolvers: Array<() => void> = [];

  constructor(highWater: number) {
    this.highWater = highWater;
  }

  stats(): SinkStats {
    return {
      accepted: this.#accepted,
      pending: this.#pending.length,
      paused: this.#paused,
    };
  }

  async write(frame: Frame): Promise<void> {
    this.#pending.push(frame);
    // BUG: never set paused / wait.
    this.#accepted += 1;
    this.#pending.shift();
  }

  async flush(): Promise<void> {
    this.#pending = [];
    this.#paused = false;
    for (const r of this.#resolvers.splice(0)) r();
  }

  get desiredSize(): number {
    return this.highWater - this.#pending.length;
  }
}
