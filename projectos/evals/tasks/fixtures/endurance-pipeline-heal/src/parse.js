export function parseRecords(raw) {
  // BUG: splits on ';' instead of newlines, and does not coerce Number.
  return String(raw)
    .split(";")
    .map((line) => line.trim())
    .filter(Boolean)
    .map((line) => {
      const [key, value] = line.split("=");
      return { key, value };
    });
}
