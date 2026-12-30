export function transformRecords(records) {
  // BUG: keeps value>=0 (should be >0) and forgets to double.
  return records
    .filter((row) => Number(row.value) >= 0)
    .map((row) => ({ key: row.key, value: Number(row.value) }));
}
