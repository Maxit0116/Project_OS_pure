export function formatCents(n) {
  return `$${(Number(n) / 100).toFixed(2)}`;
}
