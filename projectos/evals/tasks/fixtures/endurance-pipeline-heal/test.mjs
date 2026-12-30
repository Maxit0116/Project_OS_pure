import { runPipeline } from "./src/run.js";

const raw = "a=2\nb=-1\nc=3\n";
const out = runPipeline(raw);
if (out !== "a:4\nc:6") {
  console.error("bad pipeline output:", JSON.stringify(out));
  process.exit(1);
}
console.log("pass");
