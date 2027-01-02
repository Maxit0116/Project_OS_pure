import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  compact,
  replayFromSnapshot,
  replayFull,
  type StoredEvent,
} from "./src/index.ts";

const LOG: StoredEvent[] = [
  { schema: 1, seq: 1, kind: "credit", amount: 10 },
  { schema: 1, seq: 2, kind: "debit", amount: 3 },
  { schema: 2, seq: 3, kind: "credit", amountCents: 500 },
  { schema: 2, seq: 4, kind: "debit", amountCents: 200 },
];

describe("tier3 event snapshot migration", () => {
  it("upcasts v1 amounts to cents on replay", () => {
    const r = replayFull(LOG);
    // 10*100 - 3*100 + 500 - 200 = 1000
    assert.equal(r.balanceCents, 1000);
  });

  it("compact boundary keeps tail starting after atSeq", () => {
    const { snapshot, tail } = compact(LOG, 2);
    assert.equal(snapshot.throughSeq, 2);
    assert.deepEqual(
      tail.map((e) => e.seq),
      [3, 4],
    );
    const fromSnap = replayFromSnapshot(snapshot, tail);
    assert.equal(fromSnap.balanceCents, 1000);
  });

  it("replay from snapshot matches full replay on combined log", () => {
    const { snapshot, tail } = compact(LOG, 2);
    const allTail = [...LOG.filter((e) => e.seq > snapshot.throughSeq)];
    const partial = replayFromSnapshot(snapshot, allTail);
    const full = replayFull(LOG);
    assert.equal(partial.balanceCents, full.balanceCents);
  });

  it("replay is idempotent when applied twice", () => {
    const { snapshot, tail } = compact(LOG, 2);
    const once = replayFromSnapshot(snapshot, tail);
    const twice = replayFromSnapshot(snapshot, tail);
    assert.deepEqual(once, twice);
  });
});