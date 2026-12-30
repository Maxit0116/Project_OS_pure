import { parseRecords } from "./parse.js";
import { transformRecords } from "./transform.js";
import { formatRecords } from "./output.js";

export function runPipeline(raw) {
  return formatRecords(transformRecords(parseRecords(raw)));
}
