import type { Frame, SinkStats } from "./types.ts";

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
    while (this.#pending.length >= this.highWater) {
      this.#paused = true;
      await new Promise<void>((r) => this.#resolvers.push(r));
    }
    this.#pending.push(frame);
    this.#accepted += 1;
    // Simulate async consumption.
    queueMicrotask(() => this.#consumeOne());
  }

  async flush(): Promise<void> {
    while (this.#pending.length) this.#consumeOne();
    this.#paused = false;
  }

  get desiredSize(): number {
    return this.highWater - this.#pending.length;
  }

  #consumeOne(): void {
    if (!this.#pending.length) {
      this.#paused = false;
      return;
    }
    this.#pending.shift();
    if (this.#pending.length < this.highWater) {
      this.#paused = false;
      const wake = this.#resolvers.splice(0);
      for (const r of wake) r();
    }
  }
}
