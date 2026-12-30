export function calculateTotal(items) {
  return items.reduce((sum, n) => sum + n, 0);
}
