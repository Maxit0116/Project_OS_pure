import type { Backend } from "./types.ts";

/** BUG: clears WAL without snapshot — loses state. */
export function compactLog(backend: Backend): void {
  backend.replace("");
}
