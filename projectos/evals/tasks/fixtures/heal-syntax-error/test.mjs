import assert from "node:assert/strict";
import { double } from "./src/broken.js";
assert.equal(double(4), 8);
console.log("ok");
