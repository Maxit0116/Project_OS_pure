import assert from "node:assert/strict";
import { product, sum } from "./src/calc.js";
assert.equal(product(2, 3), 6);
assert.equal(sum(2, 3), 5);
console.log("ok");
