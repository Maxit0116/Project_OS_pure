import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { createStack } from "./src/index.ts";

describe("tier3 multimodule async abort", () => {
  it("round-trips CRUD via controller", async () => {
    const { controller } = createStack();
    await controller.handlePut({ id: "a", payload: "hello" });
    const got = await controller.handleGet("a");
    assert.equal(got?.payload, "hello");
    await controller.handleDelete("a");
    assert.equal(await controller.handleGet("a"), null);
  });

  it("handleGet rejects when signal is already aborted", async () => {
    const { controller } = createStack();
    await controller.handlePut({ id: "b", payload: "x" });
    const ac = new AbortController();
    ac.abort();
    await assert.rejects(
      () => controller.handleGet("b", ac.signal),
      (err: unknown) => {
        assert.ok(err instanceof Error);
        return true;
      },
    );
  });

  it("handleGet rejects when aborted during slow repository read", async () => {
    const { controller } = createStack();
    await controller.handlePut({ id: "c", payload: "y" });
    const ac = new AbortController();
    const p = controller.handleGet("c", ac.signal);
    ac.abort();
    await assert.rejects(() => p);
  });

  it("service and repository honor signal on put", async () => {
    const { controller } = createStack();
    const ac = new AbortController();
    ac.abort();
    await assert.rejects(() =>
      controller.handlePut({ id: "d", payload: "z" }, ac.signal),
    );
  });
});