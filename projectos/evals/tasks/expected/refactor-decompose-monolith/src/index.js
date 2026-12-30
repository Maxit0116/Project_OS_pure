import { compute } from "./math.js";
import { label } from "./format.js";

export { compute } from "./math.js";
export { label } from "./format.js";

export function report(n) {
  return `${label(n)} => ${compute(n)}`;
}
