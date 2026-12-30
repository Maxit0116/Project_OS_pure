import assert from "node:assert/strict";
import { formatUser } from "./src/format.js";
assert.equal(formatUser({ name: "Ada" }), "User: Ada");
assert.equal(formatUser(null), "User: Anonymous");
console.log("ok");
