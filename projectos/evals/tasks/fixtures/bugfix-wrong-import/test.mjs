import assert from "node:assert/strict";
import { run } from "./src/app.js";
assert.equal(run(), 5);
console.log("ok");
