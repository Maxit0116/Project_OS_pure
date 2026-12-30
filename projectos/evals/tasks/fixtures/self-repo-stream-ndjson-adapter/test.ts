import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { createNdjsonAdapter } from "./src/index.ts";
import type { AdapterEvent } from "./src/types.ts";

describe("self-repo ndjson adapter", () => {
  it("emits record events for complete lines split across chunks", async () => {
    const events: AdapterEvent[] = [];
    const a = createNdjsonAdapter((ev) => {
      events.push(ev);
    });
    await a.push('{"a":1');
    await a.push('}\n{"b":2}\n');
    await a.flush();
    assert.ok(events.some((e) => e.type === "record" && (e.value as { a: number }).a === 1));
    assert.ok(events.some((e) => e.type === "record" && (e.value as { b: number }).b === 2));
  });

  it("handles UTF-8 splits and emits partial events", async () => {
    const events: AdapterEvent[] = [];
    const a = createNdjsonAdapter((ev) => {
      events.push(ev);
    });
    const json = Buffer.from('{"x":"€"}\n', "utf8");
    await a.push(json.subarray(0, 7));
    assert.ok(events.some((e) => e.type === "partial"));
    await a.push(json.subarray(7));
    await a.flush();
    assert.ok(events.some((e) => e.type === "record" && (e.value as { x: string }).x === "€"));
  });

  it("serializes handlers and emits backpressure", async () => {
    const events: AdapterEvent[] = [];
    let release!: () => void;
    const gate = new Promise<void>((r) => {
      release = r;
    });
    const a = createNdjsonAdapter(async (ev) => {
      events.push(ev);
      if (ev.type === "record" && (ev.value as { id: string }).id === "1") {
        events.push({ type: "backpressure" });
        await gate;
      }
    });
    const first = a.push('{"id":"1"}\n');
    await Promise.resolve();
    const second = a.push('{"id":"2"}\n');
    await Promise.resolve();
    release();
    await Promise.all([first, second]);
    await a.flush();
    const records = events.filter((e) => e.type === "record");
    const idx1 = records.findIndex((e) => (e.value as { id: string }).id === "1");
    const idx2 = records.findIndex((e) => (e.value as { id: string }).id === "2");
    assert.ok(idx1 >= 0 && idx2 >= 0 && idx1 < idx2);
    assert.ok(events.some((e) => e.type === "backpressure"));
  });

  it("emits error events on invalid JSON lines", async () => {
    const events: AdapterEvent[] = [];
    const a = createNdjsonAdapter((ev) => {
      events.push(ev);
    });
    await a.push("not-json\n");
    await a.flush();
    assert.ok(events.some((e) => e.type === "error"));
  });
});
