import { runPipeline } from "./src/run.js";

const out = runPipeline("a=2\nb=-1\nc=3\n");
if (out !== "a:4\nc:6") {
  console.error("unexpected:", JSON.stringify(out));
  process.exit(1);
}
console.log("ok");
