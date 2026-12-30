import type { ChatMessage } from "./types.ts";

export function compactHistory(messages: ChatMessage[], _budget: number): ChatMessage[] {
  return messages.filter((m) => m.role !== "system");
}
