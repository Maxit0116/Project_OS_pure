export type { ParsedFrame, FrameHandler, Framer, Multiplexer } from "./types.ts";
export { createFramer } from "./framer.ts";
export { createMultiplexer } from "./multiplexer.ts";

export function encodeFrame(channel: number, body: string): Uint8Array {
  const bodyBytes = new TextEncoder().encode(body);
  const len = 1 + bodyBytes.length;
  const out = new Uint8Array(4 + len);
  out[0] = (len >> 24) & 0xff;
  out[1] = (len >> 16) & 0xff;
  out[2] = (len >> 8) & 0xff;
  out[3] = len & 0xff;
  out[4] = channel;
  out.set(bodyBytes, 5);
  return out;
}