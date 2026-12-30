export function formatRecords(records) {
  return records.map((r) => `${r.key}:${r.value}`).join("\n");
}
