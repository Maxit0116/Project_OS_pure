/**
 * BUG: assumes every chunk is complete UTF-8 and complete JSON lines;
 * drops partial lines / splits multi-byte sequences.
 */
export function decodeChunk(buffer: string, chunk: string): { buffer: string; lines: string[] } {
  const combined = buffer + chunk;
  const parts = combined.split("\n");
  // BUG: drops the remainder instead of keeping it as buffer
  const lines = parts.filter((p) => p.length > 0);
  return { buffer: "", lines };
}
