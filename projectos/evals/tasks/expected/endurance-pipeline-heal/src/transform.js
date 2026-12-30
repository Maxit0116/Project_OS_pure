export function transformRecords(records) {
  return records
    .filter((row) => row.value > 0)
    .map((row) => ({ key: row.key, value: row.value * 2 }));
}
