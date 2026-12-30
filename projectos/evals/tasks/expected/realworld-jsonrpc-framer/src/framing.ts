import type { JsonRpcMessage } from "./types.ts";

const encoder = new TextEncoder();
const decoder = new TextDecoder();

export type FramerMode = "content-length" | "ndjson" | "auto";
export type FramerOptions = { mode?: FramerMode };

function utf8ByteLength(text: string): number {
  return encoder.encode(text).byteLength;
}

function encodeContentLength(message: JsonRpcMessage): Uint8Array {
  const body = JSON.stringify(message);
  const header = `Content-Length: ${utf8ByteLength(body)}\r\n\r\n`;
  const out = new Uint8Array(utf8ByteLength(header) + utf8ByteLength(body));
  out.set(encoder.encode(header), 0);
  out.set(encoder.encode(body), utf8ByteLength(header));
  return out;
}

function encodeNdjson(message: JsonRpcMessage): Uint8Array {
  return encoder.encode(`${JSON.stringify(message)}\n`);
}

type ActiveMode = "content-length" | "ndjson";

export function createFramer(opts?: FramerOptions) {
  const configured = opts?.mode ?? "content-length";
  let active: ActiveMode | null = configured === "auto" ? null : configured;
  let buffer = new Uint8Array(0);

  function concat(a: Uint8Array, b: Uint8Array): Uint8Array {
    const out = new Uint8Array(a.byteLength + b.byteLength);
    out.set(a, 0);
    out.set(b, a.byteLength);
    return out;
  }

  function detectMode(buf: Uint8Array): ActiveMode {
    const skip = buf[0] === 0xfe || buf[0] === 0xff ? 2 : 0;
    const ch = buf[skip];
    if (ch === 0x7b) return "ndjson";
    return "content-length";
  }

  function parseNdjson(): JsonRpcMessage[] {
    const text = decoder.decode(buffer);
    const parts = text.split("\n");
    const complete = parts.slice(0, -1);
    const remainder = parts[parts.length - 1] ?? "";
    buffer = remainder.length > 0 ? encoder.encode(remainder) : new Uint8Array(0);
    const messages: JsonRpcMessage[] = [];
    for (const line of complete) {
      if (!line.trim()) continue;
      messages.push(JSON.parse(line) as JsonRpcMessage);
    }
    return messages;
  }

  function parseContentLength(): JsonRpcMessage[] {
    const messages: JsonRpcMessage[] = [];
    while (true) {
      const text = decoder.decode(buffer);
      const headerEnd = text.indexOf("\r\n\r\n");
      if (headerEnd === -1) break;

      const headerBlock = text.slice(0, headerEnd);
      const match = /Content-Length:\s*(\d+)/i.exec(headerBlock);
      if (!match) break;
      const contentLength = Number(match[1]);
      const headerBytes = utf8ByteLength(text.slice(0, headerEnd + 4));
      if (buffer.byteLength < headerBytes + contentLength) break;

      const bodyBytes = buffer.slice(headerBytes, headerBytes + contentLength);
      const body = decoder.decode(bodyBytes);
      messages.push(JSON.parse(body) as JsonRpcMessage);
      buffer = new Uint8Array(buffer.slice(headerBytes + contentLength));
    }
    return messages;
  }

  function encode(message: JsonRpcMessage): Uint8Array {
    const mode = active ?? "content-length";
    return mode === "ndjson" ? encodeNdjson(message) : encodeContentLength(message);
  }

  function push(chunk: Uint8Array): JsonRpcMessage[] {
    const merged = concat(buffer, chunk);
    buffer = new Uint8Array(merged);
    if (active === null) {
      if (buffer.byteLength === 0) return [];
      active = configured === "auto" ? detectMode(buffer) : configured;
    }
    return active === "ndjson" ? parseNdjson() : parseContentLength();
  }

  return { encode, push };
}