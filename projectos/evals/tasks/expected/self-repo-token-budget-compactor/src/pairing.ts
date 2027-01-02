import type { ChatMessage } from "./types.ts";

export function assertPairingValid(messages: ChatMessage[]): void {
  const open = new Set<string>();
  for (const m of messages) {
    if (m.role === "assistant" && m.tool_calls) {
      for (const tc of m.tool_calls) open.add(tc.id);
    }
    if (m.role === "tool") {
      if (!open.has(m.tool_call_id)) {
        throw new Error("orphan tool result");
      }
      open.delete(m.tool_call_id);
    }
  }
  if (open.size) throw new Error("unmatched tool calls");
}
