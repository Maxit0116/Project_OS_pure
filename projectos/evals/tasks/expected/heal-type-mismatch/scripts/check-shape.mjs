import { config } from "../src/config.js";
const ok =
  typeof config.port === "number" &&
  typeof config.name === "string";
if (!ok) {
  console.error("shape mismatch: port must be number, name must be string");
  process.exit(1);
}
console.log("shape ok");
