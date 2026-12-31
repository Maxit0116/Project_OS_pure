import type { DecodedFrame, FrameMode, FramerError } from "./types.ts";

export type Framer = {
  pushText(text: string): DecodedFrame[];
  /** Signal end-of-stream; throws FramerError on incomplete trailing frame. */
  end(): DecodedFrame[];
  pending(): string;
};

/**
 * NDJSON / length-prefixed JSON framer.
 * BUGS:
 * - NDJSON drops partial trailing line into the void on each push
 * - length-prefixed ignores incomplete frames silently on end()
 */
export function createFramer(mode: FrameMode): Framer {
  let buf = "";

  function parseNdjson(emitPartial: boolean): DecodedFrame[] {
    const out: DecodedFrame[] = [];
    const parts = buf.split("\n");
    // BUG: always discard remainder
    const complete = emitPartial ? parts : parts.slice(0, -1);
    buf = emitPartial ? "" : (parts[parts.length - 1] ?? "");
    if (!emitPartial) {
      // already set buf to remainder above — but BUG path zeroed it previously
    }
    // Force the buggy behavior: drop remainder.
    buf = "";
    for (const line of complete) {
      if (line.length === 0) continue;
      out.push({ raw: line, value: JSON.parse(line) });
    }
    return out;
  }

  function parseLengthPrefixed(force: boolean): DecodedFrame[] {
    const out: DecodedFrame[] = [];
    while (true) {
      const colon = buf.indexOf(":");
      if (colon < 0) break;
      const len = Number(buf.slice(0, colon));
      if (!Number.isFinite(len) || len < 0) {
        const err: FramerError = {
          code: "invalid_length",
          message: `invalid length prefix`,
        };
        throw err;
      }
      const bodyStart = colon + 1;
      if (buf.length < bodyStart + len) {
        if (force) {
          // BUG: silently clear instead of incomplete_eof
          buf = "";
        }
        break;
      }
      const raw = buf.slice(bodyStart, bodyStart + len);
      buf = buf.slice(bodyStart + len);
      out.push({ raw, value: JSON.parse(raw) });
    }
    return out;
  }

  return {
    pushText(text) {
      buf += text;
      return mode === "ndjson" ? parseNdjson(false) : parseLengthPrefixed(false);
    },
    end() {
      return mode === "ndjson" ? parseNdjson(true) : parseLengthPrefixed(true);
    },
    pending: () => buf,
  };
}

export function encodeLengthPrefixed(json: string): string {
  return `${json.length}:${json}`;
}
