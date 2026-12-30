import type { JsonRpcMessage } from "./types.ts";

const encoder = new TextEncoder();
const decoder = new TextDecoder();

export type FramerMode = "content-length" | "ndjson" | "auto";
export type FramerOptions = { mode?: FramerMode };

/**
 * BUGS:
 * - Content-Length uses JS string length (chars) not UTF-8 bytes
 * - push() does not retain partial chunk buffer across calls
 * - NDJSON mode never completes a trailing line without newline
 */
export function createFramer(opts?: FramerOptions) {
  const mode = opts?.mode ?? "content-length";
  let ndjsonLocked = false;

  function encode(message: JsonRpcMessage): Uint8Array {
    const body = JSON.stringify(message);
    // BUG: character length instead of UTF-8 byte length
    const header = `Content-Length: ${body.length}\r\n\r\n`;
    return encoder.encode(header + body);
  }

  function push(chunk: Uint8Array): JsonRpcMessage[] {
    const text = decoder.decode(chunk);
    if (mode === "ndjson" || (mode === "auto" && text.trimStart().startsWith("{"))) {
      ndjsonLocked = true;
      const lines = text.split("\n").filter((l) => l.length > 0);
      const messages: JsonRpcMessage[] = [];
      for (const line of lines) {
        if (!line.endsWith("}")) continue; // BUG: drops incomplete NDJSON
        messages.push(JSON.parse(line) as JsonRpcMessage);
      }
      return messages;
    }

    // BUG: no cross-chunk buffer — requires full frame in one chunk
    const headerEnd = text.indexOf("\r\n\r\n");
    if (headerEnd === -1) return [];
    const headerBlock = text.slice(0, headerEnd);
    const match = /Content-Length:\s*(\d+)/i.exec(headerBlock);
    if (!match) return [];
    const contentLength = Number(match[1]);
    const bodyStart = headerEnd + 4;
    const body = text.slice(bodyStart, bodyStart + contentLength);
    if (body.length < contentLength) return [];
    return [JSON.parse(body) as JsonRpcMessage];
  }

  void ndjsonLocked;

  return { encode, push };
}