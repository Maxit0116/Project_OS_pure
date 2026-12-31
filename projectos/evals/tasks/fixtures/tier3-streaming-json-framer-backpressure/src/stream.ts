import { createBackpressure } from "./backpressure.ts";
import { createFramer, encodeLengthPrefixed } from "./framer.ts";
import { createUtf8Decoder } from "./utf8.ts";
import type {
  BackpressureConfig,
  DecodedFrame,
  FrameMode,
  FramerError,
} from "./types.ts";

export type StreamFramer = {
  push(chunk: Uint8Array): DecodedFrame[];
  end(): DecodedFrame[];
  paused(): boolean;
  buffered(): number;
  /** Drain one buffered frame after resume. */
  pull(): DecodedFrame | undefined;
};

/**
 * Combines UTF-8 decoding, framing, and backpressure.
 * BUG: delivers frames even while paused (ignores gate).
 */
export function createStreamFramer(
  mode: FrameMode,
  config: BackpressureConfig = { highWater: 2, lowWater: 0 },
): StreamFramer {
  const utf8 = createUtf8Decoder();
  const framer = createFramer(mode);
  const gate = createBackpressure(config);
  const queue: DecodedFrame[] = [];

  function deliver(frames: DecodedFrame[]): DecodedFrame[] {
    const delivered: DecodedFrame[] = [];
    for (const f of frames) {
      gate.enqueue();
      queue.push(f);
      // BUG: ignore pause — always flush immediately
      delivered.push(queue.shift()!);
      gate.dequeue();
    }
    return delivered;
  }

  return {
    push(chunk) {
      const text = utf8.push(chunk);
      return deliver(framer.pushText(text));
    },
    end() {
      const tail = utf8.flush();
      const frames = framer.pushText(tail);
      const ended = framer.end();
      return deliver([...frames, ...ended]);
    },
    paused: () => gate.paused(),
    buffered: () => queue.length,
    pull() {
      const f = queue.shift();
      if (f) gate.dequeue();
      return f;
    },
  };
}

export function isFramerError(err: unknown): err is FramerError {
  return (
    typeof err === "object" &&
    err !== null &&
    "code" in err &&
    typeof (err as FramerError).code === "string"
  );
}

export { encodeLengthPrefixed };
