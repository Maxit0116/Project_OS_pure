import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  formatEvent,
  parseLine,
  validateEvent,
} from "./src/index.ts";

describe("ts union refactor", () => {
  it("parses discriminated events strictly", () => {
    const msg = parseLine(JSON.stringify({ kind: "message", text: "hi" }));
    assert.equal(msg.ok, true);
    if (!msg.ok) return;
    assert.equal(msg.value.kind, "message");
    if (msg.value.kind === "message") assert.equal(msg.value.text, "hi");

    const bad = parseLine(JSON.stringify({ kind: "message" }));
    assert.equal(bad.ok, false);

    const ping = parseLine(JSON.stringify({ kind: "ping" }));
    assert.equal(ping.ok, true);
    if (ping.ok) assert.equal(ping.value.kind, "ping");
  });

  it("validate + format are exhaustive on unions", () => {
    const errEv = parseLine(
      JSON.stringify({ kind: "error", code: 7, text: "nope" }),
    );
    assert.equal(errEv.ok, true);
    if (!errEv.ok) return;
    const v = validateEvent(errEv.value);
    assert.equal(v.ok, true);
    if (!v.ok) return;
    assert.equal(formatEvent(v.value), "error:7:nope");
    assert.equal(formatEvent({ kind: "ping" }), "ping");
    assert.equal(
      formatEvent({ kind: "message", text: "x" }),
      "message:x",
    );
  });

  it("rejects unknown kinds", () => {
    const r = parseLine(JSON.stringify({ kind: "other" }));
    assert.equal(r.ok, false);
  });
});
