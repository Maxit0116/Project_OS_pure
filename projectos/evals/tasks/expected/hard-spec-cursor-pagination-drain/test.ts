import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { drainAll, paginate } from "./src/index.ts";
import { makeItems } from "./src/data.ts";

describe("cursor pagination + drain", () => {
  it("walks all items without skips when limit divides evenly", () => {
    const items = makeItems(12);
    const seen: string[] = [];
    let cursor: string | null = null;
    for (;;) {
      const page = paginate(items, { limit: 4, cursor });
      seen.push(...page.items.map((i) => i.id));
      cursor = page.nextCursor;
      if (!cursor) break;
    }
    assert.deepEqual(seen, items.map((i) => i.id));
  });

  it("does not skip the item after the cursor", () => {
    const items = makeItems(5);
    const first = paginate(items, { limit: 2, cursor: null });
    assert.equal(first.items.length, 2);
    const second = paginate(items, { limit: 2, cursor: first.nextCursor });
    assert.equal(second.items[0]?.seq, 2);
  });

  it("concurrent drain emits each item exactly once", async () => {
    const items = makeItems(20);
    const got = await drainAll(items, 3, async () => {}, 3);
    const ids = got.map((i) => i.id).sort();
    assert.deepEqual(ids, items.map((i) => i.id).sort());
    assert.equal(got.length, items.length);
  });

  it("exact final page yields null cursor", () => {
    const items = makeItems(6);
    const p1 = paginate(items, { limit: 3, cursor: null });
    const p2 = paginate(items, { limit: 3, cursor: p1.nextCursor });
    assert.equal(p2.items.length, 3);
    assert.equal(p2.nextCursor, null);
  });
});
