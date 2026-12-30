import { clamp } from "./util.js";
export function boundA(n) {
  return clamp(n, 0, 10);
}
