export function computeTotal(items) {
  return items.reduce((sum, n) => sum + n, 0);
}
