import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";

const schema = JSON.parse(readFileSync(new URL("./schema/event_envelope.json", import.meta.url), "utf8"));
const php = readFileSync(new URL("./php/EventEnvelope.php", import.meta.url), "utf8");
const cs = readFileSync(new URL("./csharp/EventEnvelope.cs", import.meta.url), "utf8");
const swift = readFileSync(new URL("./swift/EventEnvelope.swift", import.meta.url), "utf8");

function enumMap(src, lang) {
  const map = {};
  if (lang === "php") {
    for (const m of src.matchAll(/case\s+(\w+)\s*=\s*(\d+)/g)) map[m[1].toLowerCase()] = Number(m[2]);
  } else if (lang === "csharp") {
    for (const m of src.matchAll(/(\w+)\s*=\s*(\d+)/g)) {
      if (["Created","Updated","Deleted"].includes(m[1])) map[m[1].toLowerCase()] = Number(m[2]);
    }
  } else {
    for (const m of src.matchAll(/case\s+(\w+)\s*=\s*(\d+)/g)) map[m[1].toLowerCase()] = Number(m[2]);
  }
  return map;
}

describe("x8d polyglot EventEnvelope contract", () => {
  it("PHP/C#/Swift enum ordinals match schema", () => {
    const expected = Object.fromEntries(
      Object.entries(schema.enums.EventKind).map(([k, v]) => [k.toLowerCase(), v]),
    );
    assert.deepEqual(enumMap(php, "php"), expected);
    assert.deepEqual(enumMap(cs, "csharp"), expected);
    assert.deepEqual(enumMap(swift, "swift"), expected);
  });

  it("JSON keys use schema snake_case across languages", () => {
    assert.match(php, /'event_id'\s*=>/);
    assert.doesNotMatch(php, /'eventId'\s*=>/);
    assert.match(cs, /\["event_id"\]/);
    assert.match(swift, /case eventId = "event_id"/);
    assert.match(swift, /case traceId = "trace_id"/);
    assert.doesNotMatch(swift, /case eventId\n/);
  });

  it("traceId is optional in all languages", () => {
    assert.match(php, /\?string \$traceId/);
    assert.match(cs, /string\? TraceId/);
    assert.match(swift, /var traceId: String\?/);
    assert.doesNotMatch(php, /public string \$traceId,/);
    assert.doesNotMatch(cs, /required string TraceId/);
  });

  it("schema field list is complete", () => {
    const names = schema.fields.map((f) => f.name).sort();
    assert.deepEqual(names, ["eventId", "kind", "payload", "traceId"]);
    const trace = schema.fields.find((f) => f.name === "traceId");
    assert.equal(trace.optional, true);
    assert.equal(trace.json, "trace_id");
  });
});
