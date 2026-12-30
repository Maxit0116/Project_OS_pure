import type { ChatMessage } from "./types.ts";

export function estimateTokens(textOrMsg: string | ChatMessage): number {
  const text = typeof textOrMsg === "string" ? textOrMsg : JSON.stringify(textOrMsg);
  return Math.ceil(text.length / 4);
}
