import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { createMultiplexer, encodeFrame } from "./src/index.ts";

function concat(chunks: Uint8Array[]): Uint8Array {
  const n = chunks.reduce((a, c) => a + c.length, 0);
  const out = new Uint8Array(n);
  let o = 0;
  for (const c of chunks) {
    out.set(c, o);
    o += c.length;
  }
  return out;
}

describe("tier3 framing backpressure", () => {
  it("reassembles a frame split across chunks", () => {
    const mux = createMultiplexer();
    const seen: string[] = [];
    mux.onFrame(1, (f) => seen.push(f.body));
    const frame = encodeFrame(1, "hello");
    const mid = Math.floor(frame.length / 2);
    mux.ingest(frame.subarray(0, mid));
    assert.deepEqual(seen, []);
    mux.ingest(frame.subarray(mid));
    assert.deepEqual(seen, ["hello"]);
  });

  it("pauses delivery until resumed", () => {
    const mux = createMultiplexer();
    const seen: string[] = [];
    mux.onFrame(2, (f) => seen.push(f.body));
    mux.setPaused(true);
    mux.ingest(encodeFrame(2, "hold"));
    assert.deepEqual(seen, []);
    mux.setPaused(false);
    mux.ingest(new Uint8Array(0));
    assert.deepEqual(seen, ["hold"]);
  });

  it("skips malformed frame and delivers following valid frames", () => {
    const mux = createMultiplexer();
    const seen: string[] = [];
    mux.onFrame(3, (f) => seen.push(f.body));
    // Oversize length prefix is unambiguously corrupt → framer must resync.
    const bad = new Uint8Array([
      0xff,
      0xff,
      0xff,
      0xff,
      3,
      ...new TextEncoder().encode("truncated"),
    ]);
    const good = encodeFrame(3, "ok");
    mux.ingest(concat([bad, good]));
    assert.deepEqual(seen, ["ok"]);
  });
});
