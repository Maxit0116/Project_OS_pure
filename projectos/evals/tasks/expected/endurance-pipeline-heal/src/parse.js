export function parseRecords(raw) {
  return String(raw)
    .split("\n")
    .map((line) => line.trim())
    .filter(Boolean)
    .map((line) => {
      const [key, value] = line.split("=");
      return { key, value: Number(value) };
    });
}
