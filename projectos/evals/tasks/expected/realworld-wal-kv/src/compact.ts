import type { WalBackend } from "./types.ts";
import { formatRecord } from "./wal.ts";

export function compactSnapshot(backend: WalBackend, snapshot: Map<string, string>): void {
  const lines: string[] = [];
  for (const [k, v] of snapshot) {
    lines.push(formatRecord({ op: "set", k, v }));
  }
  backend.truncate(lines.join(""));
}