import { run } from "./src/app.js";
import { sayHello, sayGoodbye } from "./src/greeter.js";

if (sayHello("a") !== "hi, a") {
  console.error("sayHello failed");
  process.exit(1);
}
if (sayGoodbye("a") !== "bye, a") {
  console.error("sayGoodbye failed");
  process.exit(1);
}
if (run("z") !== "hi, z") {
  console.error("run failed");
  process.exit(1);
}
console.log("ok");
