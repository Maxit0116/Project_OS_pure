import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { createApp } from "./src/index.ts";

describe("tier3 circular-dep barrel refactor", () => {
  it("creates a wired app without circular init failures", () => {
    const app = createApp();
    assert.equal(typeof app.users.upsert, "function");
    assert.equal(typeof app.orders.place, "function");
  });

  it("places an order and updates user orderCount once", () => {
    const app = createApp();
    const user = app.users.upsert("a@example.com");
    const order = app.orders.place(user.id, 1500);
    assert.equal(order.userId, user.id);
    assert.equal(order.totalCents, 1500);
    assert.equal(app.users.get(user.id)?.orderCount, 1);
    assert.deepEqual(
      app.orders.listForUser(user.id).map((o) => o.id),
      [order.id],
    );
  });

  it("keeps public barrel exports stable", async () => {
    const mod = await import("./src/index.ts");
    assert.equal(typeof mod.createApp, "function");
    assert.equal(typeof mod.createUserService, "function");
    assert.equal(typeof mod.createOrderService, "function");
  });
});
