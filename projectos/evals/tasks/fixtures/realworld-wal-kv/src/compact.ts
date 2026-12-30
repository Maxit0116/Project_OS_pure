import type { WalBackend } from "./types.ts";

/**
 * BUG: appends a marker but does not rewrite WAL to snapshot — leaves history.
 */
export function compactSnapshot(backend: WalBackend, _snapshot: Map<string, string>): void {
  backend.append('{"op":"compact"}\n');
}