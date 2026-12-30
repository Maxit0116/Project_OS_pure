import type { ChatMessage } from "./types.ts";
import { estimateTokens } from "./budget.ts";
import { assertPairingValid } from "./pairing.ts";

function totalTokens(msgs: ChatMessage[]): number {
  return msgs.reduce((n, m) => n + estimateTokens(m), 0);
}

function dropOldestNonSystem(msgs: ChatMessage[]): ChatMessage[] {
  const copy = [...msgs];
  const idx = copy.findIndex((m, i) => i > 0 && m.role !== "system");
  if (idx < 0) return copy;
  copy.splice(idx, 1);
  return copy;
}

export function compactHistory(messages: ChatMessage[], budget: number): ChatMessage[] {
  let cur = [...messages];
  assertPairingValid(cur);
  while (totalTokens(cur) > budget && cur.length > 1) {
    const next = dropOldestNonSystem(cur);
    if (next.length === cur.length) break;
    assertPairingValid(next);
    cur = next;
  }
  return cur;
}
