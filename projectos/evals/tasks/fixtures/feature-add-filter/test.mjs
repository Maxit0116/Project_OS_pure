import assert from "node:assert/strict";
import { identity } from "./src/filter.js";
assert.deepEqual(identity([1, 2]), [1, 2]);
console.log("ok");
