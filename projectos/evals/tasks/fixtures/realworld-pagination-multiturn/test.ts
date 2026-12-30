import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { paginate, seedItems } from "./src/index.ts";

describe("pagination API", () => {
  it("returns the first page with correct limit", () => {
    const page = paginate({ limit: 5 });
    assert.equal(page.items.length, 5);
    assert.equal(page.items[0]?.id, "id-01");
    assert.ok(page.nextCursor);
  });

  it("walks pages until exhaustion", () => {
    const all = [];
    let cursor: string | null = null;
    for (let i = 0; i < 10; i += 1) {
      const page = paginate({ limit: 7, cursor });
      all.push(...page.items.map((x) => x.id));
      cursor = page.nextCursor;
      if (!cursor) break;
    }
    assert.deepEqual(all, seedItems().map((x) => x.id));
  });

  it("filters by tag without breaking cursor continuity", () => {
    const first = paginate({ limit: 3, tag: "even" });
    assert.ok(first.items.every((i) => i.tag === "even"));
    assert.equal(first.items.length, 3);
    const second = paginate({ limit: 3, tag: "even", cursor: first.nextCursor });
    assert.ok(second.items.every((i) => i.tag === "even"));
    assert.equal(second.items[0]?.id, "id-08");
  });

  it("cursor remains stable relative to item id (not raw index)", () => {
    const page = paginate({ limit: 2, tag: "odd" });
    // Manually craft a cursor for last seen id of first page
    const cursor = page.nextCursor;
    assert.ok(cursor);
    // Re-reading with same cursor yields the same continuation
    const again = paginate({ limit: 2, tag: "odd", cursor });
    assert.deepEqual(
      again.items.map((i) => i.id),
      paginate({ limit: 2, tag: "odd", cursor }).items.map((i) => i.id),
    );
    assert.equal(again.items[0]?.id, "id-05");
  });

  it("handles limit<=0 and unknown cursor as empty/start safely", () => {
    assert.deepEqual(paginate({ limit: 0 }).items, []);
    assert.equal(paginate({ limit: 0 }).nextCursor, null);
    const page = paginate({ limit: 2, cursor: "id-99" });
    assert.equal(page.items.length, 0);
    assert.equal(page.nextCursor, null);
  });
});
