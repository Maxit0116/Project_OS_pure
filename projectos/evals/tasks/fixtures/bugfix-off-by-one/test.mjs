import assert from "node:assert/strict";
import { sumRange } from "./src/math.js";
assert.equal(sumRange(1, 3), 6);
assert.equal(sumRange(0, 0), 0);
console.log("ok");
