import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { ByteFramer, FrameSink, NdjsonParser } from "./src/index.ts";

function enc(s: string): Uint8Array {
  return new TextEncoder().encode(s);
}

describe("ndjson chunk parser", () => {
  it("tracks absolute byte offsets across chunks", () => {
    const framer = new ByteFramer();
    const a = framer.push(enc('{"a":1}\n'));
    assert.equal(a[0]?.byteOffset, 0);
    const b = framer.push(enc('{"b":2}\n'));
    assert.equal(b[0]?.byteOffset, a[0]!.byteLength);
    assert.equal(framer.byteOffset, a[0]!.byteLength + b[0]!.byteLength);
  });

  it("recovers from malformed frames with correct offsets", async () => {
    const sink = new FrameSink(10);
    const parser = new NdjsonParser(sink);
    const chunk = enc('{"ok":true}\nNOT_JSON\n{"x":1}\n');
    await parser.push(chunk);
    assert.equal(parser.frames.length, 3);
    assert.equal(parser.frames[0]?.type, "json");
    assert.equal(parser.frames[1]?.type, "malformed");
    assert.equal(parser.frames[2]?.type, "json");
    const bad = parser.frames[1]!;
    assert.equal(bad.byteOffset, parser.frames[0]!.byteLength);
    assert.equal(
      parser.frames[2]!.byteOffset,
      bad.byteOffset + bad.byteLength,
    );
  });

  it("applies sink backpressure when highWater is hit", async () => {
    const sink = new FrameSink(1);
    const parser = new NdjsonParser(sink);
    const payload = enc('{"a":1}\n{"b":2}\n{"c":3}\n');
    const pushPromise = parser.push(payload);
    let finished = false;
    pushPromise.then(() => {
      finished = true;
    });
    await new Promise((r) => setTimeout(r, 5));
    await Promise.race([
      pushPromise,
      new Promise((_, rej) => setTimeout(() => rej(new Error("hang")), 500)),
    ]);
    assert.equal(finished, true);
    await sink.flush();
    assert.equal(sink.stats().accepted, 3);
  });
});
