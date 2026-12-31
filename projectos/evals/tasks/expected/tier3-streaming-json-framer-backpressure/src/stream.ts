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

export function createStreamFramer(
  mode: FrameMode,
  config: BackpressureConfig = { highWater: 2, lowWater: 0 },
): StreamFramer {
  const utf8 = createUtf8Decoder();
  const framer = createFramer(mode);
  const gate = createBackpressure(config);
  const queue: DecodedFrame[] = [];

  function accept(frames: DecodedFrame[]): DecodedFrame[] {
    for (const f of frames) {
      queue.push(f);
      gate.enqueue();
    }
    const delivered: DecodedFrame[] = [];
    // Hold frames while paused (at/over highWater); consumer must pull().
    while (queue.length > 0 && !gate.paused()) {
      delivered.push(queue.shift()!);
      gate.dequeue();
    }
    return delivered;
  }

  return {
    push(chunk) {
      return accept(framer.pushText(utf8.push(chunk)));
    },
    end() {
      const frames = [
        ...framer.pushText(utf8.flush()),
        ...framer.end(),
      ];
      return accept(frames);
    },
    paused: () => gate.paused(),
    buffered: () => queue.length,
    pull() {
      if (queue.length === 0) return undefined;
      const f = queue.shift()!;
      gate.dequeue();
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
