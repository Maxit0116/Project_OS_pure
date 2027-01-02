import { clamp } from "./util.js";
export function boundB(n) {
  return clamp(n, 0, 10);
}
