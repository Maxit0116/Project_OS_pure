import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  adaptIncoming,
  adaptOutgoing,
  createCustomerApi,
  migrateToV2,
  serializeCustomer,
  toV1Compat,
  validateWire,
} from "./src/index.ts";

describe("api schema migration", () => {
  it("migrates v1 customerName to displayName", () => {
    const c = migrateToV2({ version: 1, id: "c1", customerName: "Ada" });
    assert.equal(c.version, 2);
    assert.equal(c.displayName, "Ada");
    assert.equal((c as { customerName?: string }).customerName, undefined);
  });

  it("accepts native v2 payloads", () => {
    assert.equal(validateWire({ version: 2, id: "c2", displayName: "Bob" }), null);
    const c = adaptIncoming({ version: 2, id: "c2", displayName: "Bob" });
    assert.deepEqual(adaptOutgoing(c), {
      version: 2,
      id: "c2",
      displayName: "Bob",
    });
  });

  it("round-trips through API store with name index on displayName", () => {
    const api = createCustomerApi();
    const put = api.put({ version: 1, id: "c3", customerName: "Cher" });
    assert.equal(put.ok, true);
    if (!put.ok) return;
    const body = JSON.parse(put.body);
    assert.equal(body.displayName, "Cher");
    assert.equal(body.customerName, undefined);
    assert.ok(api.lookup("Cher"));
    assert.equal(api.get("c3", 1), JSON.stringify(toV1Compat({
      version: 2,
      id: "c3",
      displayName: "Cher",
    })));
    assert.equal(
      serializeCustomer({ version: 2, id: "c3", displayName: "Cher" }),
      JSON.stringify({ version: 2, id: "c3", displayName: "Cher" }),
    );
  });
});
