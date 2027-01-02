import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { createNdjsonParser } from "./src/index.ts";

describe("NDJSON stream parser", () => {
  it("parses lines split across chunk boundaries", async () => {
    const values: unknown[] = [];
    const p = createNdjsonParser((v) => {
      values.push(v);
    });
    await p.push('{"a":1');
    await p.push('}\n{"b":2}\n');
    await p.flush();
    assert.deepEqual(values, [{ a: 1 }, { b: 2 }]);
  });

  it("handles partial UTF-8 multi-byte sequences across chunks", async () => {
    const values: unknown[] = [];
    const p = createNdjsonParser((v) => {
      values.push(v);
    });
    // € in UTF-8 is e2 82 ac — split after first byte of the string value.
    const json = Buffer.from('{"x":"€"}\n', "utf8");
    await p.push(json.subarray(0, 7)); // up through first byte of €
    await p.push(json.subarray(7));
    await p.flush();
    assert.deepEqual(values, [{ x: "€" }]);
  });

  it("applies backpressure: push waits for slow handlers", async () => {
    const order: string[] = [];
    let release!: () => void;
    const gate = new Promise<void>((r) => {
      release = r;
    });
    const p = createNdjsonParser(async (v: { id: string }) => {
      order.push("start:" + v.id);
      if (v.id === "1") await gate;
      order.push("end:" + v.id);
    });
    const first = p.push('{"id":"1"}\n');
    // Allow first handler to start.
    await Promise.resolve();
    const second = p.push('{"id":"2"}\n');
    await Promise.resolve();
    assert.deepEqual(order, ["start:1"]);
    release();
    await Promise.all([first, second]);
    await p.flush();
    assert.deepEqual(order, ["start:1", "end:1", "start:2", "end:2"]);
  });
});
