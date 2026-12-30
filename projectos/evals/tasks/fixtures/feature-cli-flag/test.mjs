import assert from "node:assert/strict";
import { formatMessage } from "./src/cli.js";
assert.equal(formatMessage([], "hi"), "hi");
console.log("ok");
