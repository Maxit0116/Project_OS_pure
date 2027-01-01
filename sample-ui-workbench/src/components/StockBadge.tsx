export function StockBadge({ available }: { available: number }) {
  const label = available <= 0 ? 'Out of stock' : available < 5 ? 'Low stock' : 'In stock'
  return <span data-stock={label.toLowerCase().replace(/ /g, '-')}>{label} ({available})</span>
}
