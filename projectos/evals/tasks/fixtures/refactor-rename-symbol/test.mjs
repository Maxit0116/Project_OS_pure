import assert from "node:assert/strict";
import { make } from "./src/main.js";
assert.deepEqual(make("Ada"), { name: "Ada", kind: "user" });
console.log("ok");
