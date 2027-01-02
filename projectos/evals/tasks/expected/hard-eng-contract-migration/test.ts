import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  adaptIncoming,
  adaptOutgoing,
  deserializeWire,
  lookupKey,
  sameAccount,
  serializeWire,
} from "./src/index.ts";

describe("contract migration", () => {
  it("deserializes wire v1 into AccountRef with default realm", () => {
    const ref = deserializeWire({ version: 1, userId: "u-9" });
    assert.equal(ref.accountId, "u-9");
    assert.equal(ref.realm, "default");
  });

  it("deserializes wire v2 preserving realm", () => {
    const ref = deserializeWire({
      version: 2,
      accountId: "a-1",
      realm: "eu",
    });
    assert.equal(ref.accountId, "a-1");
    assert.equal(ref.realm, "eu");
  });

  it("serializes AccountRef as wire v2 only", () => {
    const wire = serializeWire({ accountId: "a-2", realm: "us" });
    assert.deepEqual(wire, {
      version: 2,
      accountId: "a-2",
      realm: "us",
    });
  });

  it("sameAccount is realm-sensitive", () => {
    const a = { accountId: "x", realm: "eu" };
    const b = { accountId: "x", realm: "us" };
    assert.equal(sameAccount(a, b), false);
    assert.equal(sameAccount(a, { accountId: "x", realm: "eu" }), true);
  });

  it("lookupKey includes realm", () => {
    assert.equal(lookupKey({ accountId: "z", realm: "ap" }), "z|ap");
  });

  it("adapter roundtrip preserves identity", () => {
    const ref = { accountId: "acct", realm: "prod" };
    const wire = adaptOutgoing(ref);
    assert.equal(wire.version, 2);
    assert.equal((wire as { userId?: string }).userId, undefined);
    const back = adaptIncoming(wire);
    assert.deepEqual(back, ref);
  });
});
