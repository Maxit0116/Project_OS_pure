import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  ConfigValidationError,
  loadConfig,
  migrateToV2,
} from "./src/index.ts";

describe("config v1→v2 migration", () => {
  it("migrates v1 with feature flags preserved as enabled", () => {
    const v2 = migrateToV2({
      version: 1,
      name: "api",
      port: 3000,
      features: ["a", "b"],
    });
    assert.equal(v2.version, 2);
    assert.equal(v2.listen.port, 3000);
    assert.equal(v2.listen.host, "127.0.0.1");
    assert.deepEqual(v2.features, [
      { id: "a", enabled: true },
      { id: "b", enabled: true },
    ]);
  });

  it("accepts already-v2 configs", () => {
    const v2 = loadConfig({
      version: 2,
      name: "api",
      listen: { host: "0.0.0.0", port: 8080 },
      features: [{ id: "x", enabled: false }],
    });
    assert.equal(v2.listen.port, 8080);
    assert.equal(v2.features[0]?.enabled, false);
  });

  it("rejects invalid ports and missing name", () => {
    assert.throws(
      () => migrateToV2({ version: 1, name: "", port: 3000 }),
      ConfigValidationError,
    );
    assert.throws(
      () => migrateToV2({ version: 1, name: "x", port: -1 }),
      ConfigValidationError,
    );
    assert.throws(
      () => migrateToV2({ version: 1, name: "x", port: 99999 }),
      ConfigValidationError,
    );
  });

  it("rejects unknown versions", () => {
    assert.throws(
      () => loadConfig({ version: 3, name: "x" }),
      ConfigValidationError,
    );
  });
});
