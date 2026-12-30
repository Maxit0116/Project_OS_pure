export function decodeChunk(
  buffer: string,
  chunk: string,
): { buffer: string; lines: string[] } {
  const combined = buffer + chunk;
  const parts = combined.split("\n");
  const rest = parts.pop() ?? "";
  const lines = parts.filter((p) => p.length > 0);
  return { buffer: rest, lines };
}
