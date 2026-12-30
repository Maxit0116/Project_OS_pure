import assert from "node:assert/strict";
import { product } from "./src/calc.js";
assert.equal(product(2, 3), 6);
console.log("ok");
