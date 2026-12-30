/** BUG: drops partial lines and ignores UTF-8 multibyte boundaries. */
export function decodeChunk(textBuffer: string, chunk: string): { buffer: string; lines: string[] } {
  const lines = (textBuffer + chunk).split("\n");
  return { buffer: "", lines };
}
