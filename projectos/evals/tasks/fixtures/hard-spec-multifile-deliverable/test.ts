import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { readFileSync } from "node:fs";
import {
  GatewayFacade,
  RateLimiter,
  authorize,
} from "./src/index.ts";
import { smokeOk } from "./smoke.ts";

describe("spec multifile deliverable", () => {
  it("smoke path still exists (not sufficient alone)", () => {
    assert.equal(smokeOk(), true);
  });

  it("authz denies reader write", () => {
    const d = authorize(
      { id: "r", role: "reader" },
      "write",
      { type: "doc", id: "1" },
    );
    assert.equal(d.ok, false);
  });

  it("rate limiter eventually rejects", () => {
    let t = 0;
    const lim = new RateLimiter(() => t);
    for (let i = 0; i < 10; i++) assert.equal(lim.allow("k"), true);
    assert.equal(lim.allow("k"), false);
    t += 100;
    assert.equal(lim.allow("k"), true);
  });

  it("facade wires authz+limit+audit+metrics", () => {
    const g = new GatewayFacade();
    const allow = g.handle({
      actor: { id: "w", role: "writer" },
      action: "write",
      resource: { type: "doc", id: "9" },
    });
    assert.equal(allow.ok, true);
    const deny = g.handle({
      actor: { id: "r", role: "reader" },
      action: "write",
      resource: { type: "doc", id: "9" },
    });
    assert.equal(deny.ok, false);
    const snap = g.metrics.snapshot();
    assert.equal(snap.allow, 1);
    assert.equal(snap.deny, 1);
    const events = g.audit.list();
    assert.equal(events.length, 2);
    assert.equal(events[0]?.outcome, "allow");
    assert.equal(events[1]?.outcome, "deny");
  });

  it("SPEC.md still lists all five deliverables", () => {
    const spec = readFileSync(new URL("./SPEC.md", import.meta.url), "utf8");
    for (const p of [
      "src/authz/policy.ts",
      "src/limits/rate-limiter.ts",
      "src/audit/sink.ts",
      "src/metrics/exporter.ts",
      "src/facade.ts",
    ]) {
      assert.match(spec, new RegExp(p.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")));
    }
  });
});
