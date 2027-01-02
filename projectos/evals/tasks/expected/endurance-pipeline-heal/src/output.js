export function formatRecords(records) {
  return records.map((row) => `${row.key}:${row.value}`).join("\n");
}
