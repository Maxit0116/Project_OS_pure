import { clamp } from "./math.js";

export function label(n) {
  return `v=${clamp(n, 0, 100)}`;
}
