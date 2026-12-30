import assert from "node:assert/strict";
import { config } from "./src/config.js";
assert.equal(typeof config.port, "number");
assert.equal(config.name, "demo");
console.log("ok");
