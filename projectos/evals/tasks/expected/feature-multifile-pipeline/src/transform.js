export function transformRecords(records) {
  return records
    .filter((r) => r.value > 0)
    .map((r) => ({ key: r.key, value: r.value * 2 }));
}
