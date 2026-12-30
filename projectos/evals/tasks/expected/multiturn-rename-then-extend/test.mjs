import assert from "node:assert/strict";
import { run } from "./src/app.js";
import { sayHello, sayGoodbye } from "./src/greeter.js";
assert.equal(sayHello("Ada"), "hello, Ada");
assert.equal(sayGoodbye("Ada"), "bye, Ada");
assert.equal(run("Ada"), "hello, Ada / bye, Ada");
console.log("ok");
