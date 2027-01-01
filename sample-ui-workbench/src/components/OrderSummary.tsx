import { formatMoney } from '../lib/money'
import type { Order } from '../orders/orderTypes'

export function OrderSummary({ order }: { order: Order }) {
  return (
    <section aria-label="Order summary">
      <h3>Order {order.id}</h3>
      <p>Status: {order.status}</p>
      <ul>
        {order.items.map((item) => (
          <li key={item.sku}>
            {item.title} × {item.quantity} — {formatMoney(item.unitPrice)}
          </li>
        ))}
      </ul>
      <p>Total: {formatMoney(order.total)}</p>
    </section>
  )
}
