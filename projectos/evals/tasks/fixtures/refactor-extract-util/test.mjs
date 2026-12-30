import assert from "node:assert/strict";
import { boundA } from "./src/a.js";
import { boundB } from "./src/b.js";
assert.equal(boundA(15), 10);
assert.equal(boundB(-2), 0);
console.log("ok");
