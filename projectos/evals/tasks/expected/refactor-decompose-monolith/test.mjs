import { report } from "./src/index.js";

if (report(10) !== "v=10 => 20") {
  console.error("report(10) failed");
  process.exit(1);
}
if (report(-5) !== "v=0 => 0") {
  console.error("report(-5) failed");
  process.exit(1);
}
if (report(200) !== "v=100 => 200") {
  console.error("report(200) failed");
  process.exit(1);
}
console.log("ok");
