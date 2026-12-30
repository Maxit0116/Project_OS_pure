export function computeTotal(items) {
  return items.reduce((sum, item) => sum + Number(item.price || 0), 0);
}
