import assert from "node:assert/strict";
import { GREETING, greet } from "./src/greet.js";
assert.equal(GREETING, "hello");
assert.equal(greet("Ada"), "hello, Ada");
console.log("ok");
