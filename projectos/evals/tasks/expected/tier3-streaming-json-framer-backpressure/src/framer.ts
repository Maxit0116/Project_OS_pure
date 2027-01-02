import type { DecodedFrame, FrameMode, FramerError } from "./types.ts";

export type Framer = {
  pushText(text: string): DecodedFrame[];
  /** Signal end-of-stream; throws FramerError on incomplete trailing frame. */
  end(): DecodedFrame[];
  pending(): string;
};

function throwIncomplete(pending: string): never {
  const err: FramerError = {
    code: "incomplete_eof",
    message: `incomplete frame at eof: ${pending.slice(0, 32)}`,
  };
  throw err;
}

export function createFramer(mode: FrameMode): Framer {
  let buf = "";

  function parseNdjson(flush: boolean): DecodedFrame[] {
    const out: DecodedFrame[] = [];
    const parts = buf.split("\n");
    const remainder = flush ? "" : (parts.pop() ?? "");
    buf = remainder;
    for (const line of parts) {
      if (line.length === 0) continue;
      try {
        out.push({ raw: line, value: JSON.parse(line) });
      } catch {
        const err: FramerError = {
          code: "invalid_json",
          message: `invalid json: ${line.slice(0, 32)}`,
        };
        throw err;
      }
    }
    if (flush && remainder.length > 0) {
      // leftover without trailing newline at EOF is incomplete for NDJSON
      throwIncomplete(remainder);
    }
    return out;
  }

  function parseLengthPrefixed(force: boolean): DecodedFrame[] {
    const out: DecodedFrame[] = [];
    while (true) {
      if (buf.length === 0) break;
      const colon = buf.indexOf(":");
      if (colon < 0) {
        if (force) throwIncomplete(buf);
        break;
      }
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
        if (force) throwIncomplete(buf);
        break;
      }
      const raw = buf.slice(bodyStart, bodyStart + len);
      buf = buf.slice(bodyStart + len);
      try {
        out.push({ raw, value: JSON.parse(raw) });
      } catch {
        const err: FramerError = {
          code: "invalid_json",
          message: `invalid json: ${raw.slice(0, 32)}`,
        };
        throw err;
      }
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
