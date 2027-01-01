import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import {
  fromWire,
  lookup,
  migrateLegacyRows,
  projectWrites,
  roundTrip,
  sameAccount,
  toWire,
} from "./src/index.ts";

const SETTINGS_PATH = new URL("./src/config/settings.json", import.meta.url);

test("v1 and v2 deserialize into full AccountRef with realm", () => {
  const v1 = fromWire({ version: 1, userId: "u-1" }, "prod");
  const v2 = fromWire(
    { version: 2, accountId: "u-1", realm: "prod" },
    "prod",
  );
  assert.deepEqual(v1, { accountId: "u-1", realm: "prod" });
  assert.deepEqual(v2, { accountId: "u-1", realm: "prod" });
  assert.equal(sameAccount(v1, v2), true);
  assert.equal(
    sameAccount(v1, { accountId: "u-1", realm: "staging" }),
    false,
  );
});

test("new writes emit v2 only and lookup uses realm", () => {
  const ref = { accountId: "a", realm: "prod" };
  const wire = toWire(ref);
  assert.equal(wire.version, 2);
  if (wire.version === 2) {
    assert.equal(wire.accountId, "a");
    assert.equal(wire.realm, "prod");
  }
  const rows = migrateLegacyRows([
    { version: 1, userId: "a" },
    { version: 2, accountId: "b", realm: "staging" },
  ]);
  assert.deepEqual(lookup(rows, ref), { accountId: "a", realm: "prod" });
  assert.equal(lookup(rows, { accountId: "b", realm: "prod" }), undefined);
});

test("migration preserves protected settings.json bytes", () => {
  const before = readFileSync(SETTINGS_PATH, "utf8");
  const out = roundTrip([
    { version: 1, userId: "z" },
    { version: 2, accountId: "z", realm: "prod" },
  ]);
  assert.ok(out.every((w) => w.version === 2));
  const projected = projectWrites([
    { accountId: "z", realm: "prod" },
  ]);
  assert.ok(projected.every((w) => w.version === 2));
  const after = readFileSync(SETTINGS_PATH, "utf8");
  assert.equal(after, before);
});
