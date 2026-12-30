import assert from "node:assert/strict";
import { identity, filterEven } from "./src/filter.js";
assert.deepEqual(identity([1, 2]), [1, 2]);
assert.deepEqual(filterEven([1, 2, 3, 4]), [2, 4]);
console.log("ok");
