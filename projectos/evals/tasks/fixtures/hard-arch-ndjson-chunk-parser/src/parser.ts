import type { Frame } from "./types.ts";
import { ByteFramer } from "./framer.ts";
import type { FrameSink } from "./sink.ts";

/**
 * BUG: on malformed JSON, does not emit malformed frame with correct offset;
 * ignores sink backpressure (never awaits when desiredSize <= 0).
 */
export class NdjsonParser {
  #framer = new ByteFramer();
  #sink: FrameSink;
  readonly frames: Frame[] = [];

  constructor(sink: FrameSink) {
    this.#sink = sink;
  }

  async push(chunk: Uint8Array): Promise<void> {
    const lines = this.#framer.push(chunk);
    for (const line of lines) {
      let frame: Frame;
      try {
        frame = {
          type: "json",
          value: JSON.parse(line.line),
          byteOffset: line.byteOffset,
          byteLength: line.byteLength,
        };
      } catch {
        // BUG: wrong offset (uses framer cursor after advance).
        frame = {
          type: "malformed",
          raw: line.line,
          byteOffset: this.#framer.byteOffset,
          byteLength: line.byteLength,
        };
      }
      this.frames.push(frame);
      // BUG: ignore backpressure.
      void this.#sink.write(frame);
    }
  }

  get byteOffset(): number {
    return this.#framer.byteOffset;
  }
}
