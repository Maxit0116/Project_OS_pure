export function formatRecords(records) {
  // BUG: joins with comma instead of newline, uses '=' instead of ':'.
  return records.map((row) => `${row.key}=${row.value}`).join(",");
}
