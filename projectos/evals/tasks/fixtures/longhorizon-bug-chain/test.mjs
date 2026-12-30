import { pipeline } from "./src/app.js";

if (pipeline(5) !== 11) {
  console.error("expected pipeline(5) === 11, got", pipeline(5));
  process.exit(1);
}
console.log("ok");
