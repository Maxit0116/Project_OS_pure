import assert from "node:assert/strict";
import { checkout } from "./src/checkout.js";
assert.equal(checkout([1, 2, 3]), 6);
console.log("ok");
