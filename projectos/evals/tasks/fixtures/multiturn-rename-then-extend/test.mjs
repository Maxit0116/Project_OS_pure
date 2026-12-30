import assert from "node:assert/strict";
import { run } from "./src/app.js";
assert.equal(run("Ada"), "hello, Ada");
console.log("ok");
