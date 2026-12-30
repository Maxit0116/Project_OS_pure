import { readFileSync } from "node:fs";

function mustInclude(path, needle) {
  const src = readFileSync(path, "utf8");
  if (!src.includes(needle)) {
    console.error(`SHAPE fail ${path}: missing ${needle}`);
    process.exit(1);
  }
}

mustInclude("src/parse.js", "split(\"\\n\")");
mustInclude("src/parse.js", "Number(");
mustInclude("src/transform.js", "value > 0");
mustInclude("src/transform.js", "value * 2");
mustInclude("src/output.js", "join(\"\\n\")");
mustInclude("src/output.js", "${row.key}:${row.value}");
console.log("shape ok");
