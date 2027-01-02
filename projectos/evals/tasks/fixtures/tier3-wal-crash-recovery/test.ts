import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  buildCheckpoint,
  compactAfterCheckpoint,
  createWal,
  crc32,
  frameSize,
  recoverWal,
  replay,
  scanValidPrefix,
} from "./src/index.ts";

describe("tier3 wal crash recovery", () => {
  it("rejects torn tail after simulated crash cut", () => {
    const wal = createWal();
    wal.append("alpha");
    wal.append("bravo-long-payload");
    const full = wal.bytes();
    const cut = full.length - 5; // tear inside last CRC/payload
    wal.truncateBytes(cut);
    const recovered = recoverWal(wal.bytes());
    assert.equal(recovered.records.length, 1);
    assert.equal(recovered.records[0]?.payload, "alpha");
    assert.equal(recovered.validBytes, scanValidPrefix(wal.bytes()));
    assert.equal(recovered.validBytes, frameSize("alpha"));
  });

  it("CRC detects single-bit corruption", () => {
    const wal = createWal();
    wal.append("ok");
    const bytes = wal.bytes();
    const corrupt = Uint8Array.from(bytes);
    corrupt[5] = corrupt[5]! ^ 0x01;
    const recovered = recoverWal(corrupt);
    assert.equal(recovered.records.length, 0);
    assert.equal(recovered.validBytes, 0);
    assert.notEqual(crc32(corrupt.subarray(4, 6)), crc32(bytes.subarray(4, 6)));
  });

  it("compaction checkpoint then replay is idempotent across crash", () => {
    const wal = createWal();
    wal.append("a");
    wal.append("b");
    wal.append("c");
    const recovered = recoverWal(wal.bytes());
    const cp = buildCheckpoint(recovered.records.slice(0, 2));
    assert.equal(cp.throughSeq, 2);
    const compacted = compactAfterCheckpoint(wal.bytes(), cp);
    const tail = recoverWal(compacted).records;
    assert.deepEqual(
      tail.map((r) => r.payload),
      ["c"],
    );
    const view = replay(cp, tail);
    assert.equal(view, "a|b|c");
    assert.equal(replay(cp, tail), view);
  });
});
