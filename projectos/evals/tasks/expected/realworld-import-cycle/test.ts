import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  describeUser,
  formatMoney,
  invoice,
  planLabel,
  userLabel,
} from "./src/index.ts";

describe("import-cycle refactor", () => {
  it("formatMoney lives behind stable export", () => {
    assert.equal(formatMoney(999), "$9.99");
  });

  it("describeUser does not need billing cycle", () => {
    assert.equal(
      describeUser({ id: "u1", planId: "basic" }),
      "user=u1 plan=basic fee=$0.10",
    );
  });

  it("planLabel uses local plan id only (no user import)", () => {
    assert.equal(planLabel({ id: "pro", priceCents: 1 }), "plan:pro");
  });

  it("invoice composes without circular runtime", () => {
    assert.equal(
      invoice({ id: "u1", planId: "basic" }),
      "user=u1 plan=basic fee=$0.10 charge=$9.99",
    );
  });

  it("userLabel remains exported", () => {
    assert.equal(userLabel("z"), "U:z");
  });
});
