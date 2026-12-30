import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  appendEvent,
  compactLog,
  createMemoryBackend,
  recoverState,
  type EventRecord,
} from "./src/index.ts";

function ev(seq: number, type: string, payload: string): EventRecord {
  return { seq, at: seq, type, payload };
}

describe("self-repo checkpoint replay", () => {
  it("append and recover in order", () => {
    const backend = createMemoryBackend();
    appendEvent(backend, ev(1, "set", "a"));
    appendEvent(backend, ev(2, "set", "b"));
    const st = recoverState(backend);
    assert.equal(st.cursor, 2);
    assert.deepEqual(st.values, { a: "1", b: "1" });
  });

  it("ignores torn tail JSONL on recover", () => {
    const backend = createMemoryBackend();
    appendEvent(backend, ev(1, "set", "x"));
    backend.appendRaw('{"seq":2,');
    const st = recoverState(backend);
    assert.equal(st.cursor, 1);
    assert.deepEqual(st.values, { x: "1" });
  });

  it("compact rewrites snapshot and preserves logical state", () => {
    const backend = createMemoryBackend();
    appendEvent(backend, ev(1, "set", "k"));
    appendEvent(backend, ev(2, "del", "k"));
    appendEvent(backend, ev(3, "set", "k"));
    const before = backend.bytes();
    compactLog(backend);
    assert.ok(backend.bytes() < before);
    const st = recoverState(backend);
    assert.equal(st.cursor, 3);
    assert.deepEqual(st.values, { k: "1" });
  });

  it("recover after compact resumes cursor", () => {
    const backend = createMemoryBackend();
    appendEvent(backend, ev(1, "set", "p"));
    compactLog(backend);
    appendEvent(backend, ev(2, "set", "q"));
    const st = recoverState(backend);
    assert.equal(st.cursor, 2);
    assert.deepEqual(st.values, { p: "1", q: "1" });
  });
});
