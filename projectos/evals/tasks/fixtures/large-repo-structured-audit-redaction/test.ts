import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { redactSensitive, createLogger } from "./packages/core/index.ts";
import { createAuditSink, withAuditLogging, jsonOk } from "./packages/api/index.ts";
import { diagnose } from "./packages/cli/index.ts";

describe("structured audit redaction", () => {
  it("redacts nested secrets without mutating the caller object", () => {
    const input = {
      user: "alice",
      password: "p@ss",
      nested: { apiKey: "sk-live", email: "a@b.c", ok: 1 },
      list: [{ token: "t1" }, { keep: true }],
    };
    const copy = JSON.parse(JSON.stringify(input));
    const out = redactSensitive(input);
    assert.deepEqual(input, copy, "caller object must remain unchanged");
    assert.equal((out as typeof input).password, "[REDACTED]");
    assert.equal((out as typeof input).nested.apiKey, "[REDACTED]");
    assert.equal((out as typeof input).nested.email, "[REDACTED]");
    assert.equal((out as typeof input).nested.ok, 1);
    assert.equal((out as typeof input).list[0]?.token, "[REDACTED]");
  });

  it("logger + audit middleware + diagnose all redact", async () => {
    const logger = createLogger({ redact: true });
    logger.info("login", {
      email: "x@y.z",
      password: "secret",
      nested: { token: "abc" },
    });
    const rec = logger.records()[0];
    assert.equal(rec?.data?.password, "[REDACTED]");
    assert.equal(rec?.data?.email, "[REDACTED]");
    assert.equal((rec?.data?.nested as { token: string }).token, "[REDACTED]");

    const sink = createAuditSink();
    const body = {
      authorization: "Bearer ZZZ",
      profile: { ssn: "111-22-3333", name: "bob" },
    };
    const original = JSON.parse(JSON.stringify(body));
    await withAuditLogging(
      {
        tenantId: "t",
        method: "POST",
        path: "/jobs",
        body,
      },
      logger,
      sink,
      () => jsonOk({ ok: true, token: "response-secret" }),
    );
    assert.deepEqual(body, original);
    const ev = sink.events()[0];
    assert.equal(
      (ev?.data.request as { authorization: string }).authorization,
      "[REDACTED]",
    );
    assert.equal(
      (ev?.data.request as { profile: { ssn: string } }).profile.ssn,
      "[REDACTED]",
    );
    assert.equal(
      (ev?.data.response as { token: string }).token,
      "[REDACTED]",
    );

    const bag = {
      phone: "555-0100",
      secret: "top",
      nested: { api_key: "k" },
    };
    const before = JSON.parse(JSON.stringify(bag));
    const diag = diagnose(bag, logger);
    assert.deepEqual(bag, before);
    assert.equal(diag.data?.phone, "[REDACTED]");
    assert.equal(diag.data?.secret, "[REDACTED]");
    assert.equal((diag.data?.nested as { api_key: string }).api_key, "[REDACTED]");
  });
});
