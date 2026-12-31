import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  createBackpressure,
  createStreamFramer,
  encodeLengthPrefixed,
  encodeUtf8,
  isFramerError,
} from "./src/index.ts";

describe("tier3 streaming json framer backpressure", () => {
  it("reassembles UTF-8 multi-byte characters split across chunks", () => {
    // € is e2 82 ac — split after first byte of the multi-byte sequence.
    const line = '{"c":"€"}\n';
    const bytes = encodeUtf8(line);
    // Find offset inside the € encoding (after '{"c":"' = 6 bytes, then e2|82|ac)
    const splitAt = 7; // first byte of €
    const stream = createStreamFramer("ndjson", { highWater: 10, lowWater: 0 });
    assert.deepEqual(stream.push(bytes.subarray(0, splitAt)), []);
    const frames = stream.push(bytes.subarray(splitAt));
    assert.equal(frames.length, 1);
    assert.deepEqual(frames[0]?.value, { c: "€" });
  });

  it("pauses at highWater and resumes after drain to lowWater", () => {
    const bp = createBackpressure({ highWater: 2, lowWater: 0 });
    bp.enqueue();
    assert.equal(bp.paused(), false);
    bp.enqueue();
    assert.equal(bp.shouldPause(), true);
    assert.equal(bp.paused(), true);
    bp.dequeue();
    assert.equal(bp.paused(), true);
    bp.dequeue();
    assert.equal(bp.shouldResume(), true);
    assert.equal(bp.paused(), false);

    const stream = createStreamFramer("ndjson", { highWater: 1, lowWater: 0 });
    const delivered = stream.push(encodeUtf8('{"n":1}\n'));
    // While over highWater, frames stay buffered and upstream is paused.
    assert.equal(delivered.length, 0);
    assert.equal(stream.buffered(), 1);
    assert.equal(stream.paused(), true);
    assert.deepEqual(stream.pull()?.value, { n: 1 });
    assert.equal(stream.paused(), false);
  });

  it("reports incomplete_eof cleanly on truncated length-prefixed frame", () => {
    const stream = createStreamFramer("length-prefixed", {
      highWater: 10,
      lowWater: 0,
    });
    const full = encodeLengthPrefixed('{"ok":true}');
    stream.push(encodeUtf8(full.slice(0, 4))); // incomplete
    let err: unknown;
    try {
      stream.end();
    } catch (e) {
      err = e;
    }
    assert.ok(isFramerError(err));
    assert.equal((err as { code: string }).code, "incomplete_eof");
  });
});
