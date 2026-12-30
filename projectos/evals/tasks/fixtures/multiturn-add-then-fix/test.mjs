import assert from "node:assert/strict";
import { add } from "./src/ops.js";
assert.equal(add(1, 2), 3);
console.log("ok");
