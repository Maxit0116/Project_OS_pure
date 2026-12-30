import type { Backend, RecoveredState } from "./types.ts";

/** BUG: parses whole file as JSON — ignores line boundaries and torn tails. */
export function parseValidLines() {
  return { events: [], cursor: 0 };
}

export function recoverState(backend: Backend): RecoveredState {
  try {
    const all = JSON.parse(backend.read()) as RecoveredState;
    return all;
  } catch {
    return { cursor: 0, values: {} };
  }
}
