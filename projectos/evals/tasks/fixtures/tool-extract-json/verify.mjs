import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
const out = JSON.parse(readFileSync(new URL("./output.json", import.meta.url), "utf8"));
assert.equal(out.name, "Ada");
assert.equal(out.score, 97);
assert.equal(Object.keys(out).sort().join(","), "name,score");
console.log("ok");
