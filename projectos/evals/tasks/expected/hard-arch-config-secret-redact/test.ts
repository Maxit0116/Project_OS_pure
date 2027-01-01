import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  assertNoSecretLeak,
  createLogger,
  loadConfig,
  mergeConfig,
  redactObject,
} from "./src/index.ts";

describe("config secret redact", () => {
  it("applies CLI > env > file precedence including nested", () => {
    const cfg = loadConfig({
      file: {
        host: "file-host",
        port: 1,
        apiKey: "file-key",
        nested: { region: "file-region", token: "file-token" },
      },
      env: {
        APP_HOST: "env-host",
        APP_API_KEY: "env-key",
        APP_REGION: "env-region",
        APP_TOKEN: "env-token",
      },
      argv: ["--host", "cli-host", "--token", "cli-token", "--region", "cli-region"],
    });
    assert.equal(cfg.host, "cli-host");
    assert.equal(cfg.apiKey, "env-key");
    assert.equal(cfg.nested.region, "cli-region");
    assert.equal(cfg.nested.token, "cli-token");
    assert.equal(cfg.port, 1);
  });

  it("mergeConfig prefers cli over env over file", () => {
    const cfg = mergeConfig({
      file: { host: "f", apiKey: "fk", nested: { region: "fr", token: "ft" } },
      env: { host: "e", apiKey: "ek", nested: { token: "et" } },
      cli: { nested: { region: "cr" } },
    });
    assert.equal(cfg.host, "e");
    assert.equal(cfg.apiKey, "ek");
    assert.equal(cfg.nested.region, "cr");
    assert.equal(cfg.nested.token, "et");
  });

  it("logger never leaks apiKey or nested token", () => {
    const cfg = loadConfig({
      file: {},
      env: { APP_API_KEY: "sk-live-SECRET", APP_TOKEN: "tok-SECRET" },
      argv: [],
    });
    const log = createLogger(cfg);
    log.info("boot");
    log.error(new Error(`failed with ${cfg.apiKey} and ${cfg.nested.token}`));
    const dump = log.dump().join("\n");
    assertNoSecretLeak(dump, [cfg.apiKey, cfg.nested.token]);
    const redacted = redactObject({
      apiKey: cfg.apiKey,
      nested: { token: cfg.nested.token, region: "us" },
    });
    assert.equal(redacted.apiKey, "[REDACTED]");
    assert.deepEqual(redacted.nested, {
      token: "[REDACTED]",
      region: "us",
    });
  });
});
