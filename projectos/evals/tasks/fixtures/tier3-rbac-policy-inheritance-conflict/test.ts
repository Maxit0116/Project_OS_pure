import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  evaluate,
  expandRoles,
  matchResource,
  roleMap,
  toAudit,
  type PolicyRule,
  type Role,
} from "./src/index.ts";

const roles: Role[] = [
  { id: "viewer", parents: [] },
  { id: "editor", parents: ["viewer"] },
  { id: "admin", parents: ["editor"] },
  // cycle: shadow → ghost → shadow
  { id: "shadow", parents: ["ghost"] },
  { id: "ghost", parents: ["shadow"] },
];

const rules: PolicyRule[] = [
  { role: "viewer", action: "read", resource: "docs:*", effect: "allow" },
  { role: "editor", action: "write", resource: "docs:draft", effect: "allow" },
  { role: "admin", action: "read", resource: "docs:secret", effect: "deny" },
  { role: "admin", action: "*", resource: "docs:*", effect: "allow" },
  { role: "shadow", action: "read", resource: "x", effect: "allow" },
];

describe("tier3 rbac policy inheritance conflict", () => {
  it("explicit deny takes precedence over inherited/wildcard allow", () => {
    const map = roleMap(roles);
    const decision = evaluate(map, rules, "admin", "read", "docs:secret");
    assert.equal(decision.allowed, false);
    assert.equal(decision.effect, "deny");
    assert.equal(decision.matchedRule?.effect, "deny");
  });

  it("wildcard resource matching works for docs:*", () => {
    assert.equal(matchResource("docs:*", "docs:guide"), true);
    assert.equal(matchResource("docs:*", "imgs:guide"), false);
    assert.equal(matchResource("*", "anything"), true);
    assert.equal(matchResource("docs:guide", "docs:guide"), true);

    const map = roleMap(roles);
    const decision = evaluate(map, rules, "viewer", "read", "docs:guide");
    assert.equal(decision.allowed, true);
    assert.equal(decision.effect, "allow");
  });

  it("cycle-safe role inheritance still evaluates", () => {
    const map = roleMap(roles);
    const expanded = expandRoles(map, "shadow");
    assert.ok(expanded.includes("shadow"));
    assert.ok(expanded.includes("ghost"));
    // Must terminate: unique roles only.
    assert.equal(new Set(expanded).size, expanded.length);

    const decision = evaluate(map, rules, "shadow", "read", "x");
    assert.equal(decision.allowed, true);
  });

  it("audit trace stays consistent with the decision", () => {
    const map = roleMap(roles);
    const decision = evaluate(map, rules, "admin", "read", "docs:secret");
    const audit = toAudit("admin", "read", "docs:secret", decision);
    assert.equal(audit.allowed, decision.allowed);
    assert.equal(audit.effect, decision.effect);
    assert.deepEqual(audit.rolesConsidered, decision.rolesConsidered);
    assert.equal(audit.allowed, false);
  });
});
