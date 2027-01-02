import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  authorize,
  displayName,
  isAuthed,
  isOk,
  parseUser,
  requireUser,
} from "./src/index.ts";
import type { AuthedUser, Result, User } from "./src/types.ts";

describe("generic narrowing + discriminated unions", () => {
  it("isOk is a type predicate that narrows Result", () => {
    const ok: Result<number> = { ok: true, value: 42 };
    const err: Result<number> = { ok: false, error: "x" };
    assert.equal(isOk(ok), true);
    assert.equal(isOk(err), false);
    if (isOk(ok)) {
      assert.equal(ok.value, 42);
    }
  });

  it("isAuthed is a type predicate for admin|member", () => {
    const admin: User = { id: "a", role: "admin" };
    const guest: User = { id: "g", role: "guest" };
    assert.equal(isAuthed(admin), true);
    assert.equal(isAuthed(guest), false);
    if (isAuthed(admin)) {
      const authed: AuthedUser = admin;
      assert.ok(authed.role === "admin" || authed.role === "member");
    }
  });

  it("authorize rejects guests", () => {
    const guest = authorize({ id: "g", role: "guest" });
    assert.equal(guest.ok, false);
    const member = authorize({ id: "m", role: "member" });
    assert.equal(member.ok, true);
    if (member.ok) assert.equal(member.value.role, "member");
  });

  it("requireUser throws on bad input and returns User on ok", () => {
    assert.throws(() => requireUser(null));
    assert.deepEqual(requireUser({ id: "u", role: "guest" }), {
      id: "u",
      role: "guest",
    });
  });

  it("displayName prefixes role", () => {
    assert.equal(displayName({ id: "1", role: "admin" }), "admin:1");
    assert.equal(displayName({ id: "2", role: "guest" }), "guest:2");
  });

  it("parseUser validates shape", () => {
    assert.equal(parseUser({ id: "", role: "admin" }).ok, false);
    assert.equal(parseUser({ id: "x", role: "nope" }).ok, false);
    assert.equal(isOk(parseUser({ id: "x", role: "admin" })), true);
  });
});
