import { createId } from '../lib/ids'
import type { Money } from '../lib/money'
import { quoteCart } from '../pricing/priceCalculator'
import { reserveForOrder } from '../inventory/reservations'
import type { Order, OrderItem, OrderStatus } from './orderTypes'

const orders = new Map<string, Order>()

export function createOrder(input: {
  customerId: string
  items: OrderItem[]
  now?: string
}): Order {
  const now = input.now ?? new Date().toISOString()
  const quote = quoteCart(
    input.items.map((item) => ({
      sku: item.sku,
      unitPrice: item.unitPrice,
      quantity: item.quantity,
    })),
  )
  const order: Order = {
    id: createId('ord'),
    customerId: input.customerId,
    status: 'pending_payment',
    items: input.items,
    total: quote.total,
    createdAt: now,
    updatedAt: now,
  }
  reserveForOrder(
    order.id,
    input.items.map((i) => ({ sku: i.sku, quantity: i.quantity })),
    now,
  )
  orders.set(order.id, order)
  return order
}

export function transitionOrder(orderId: string, status: OrderStatus, now = new Date().toISOString()): Order {
  const order = orders.get(orderId)
  if (!order) throw new Error(`Order not found: ${orderId}`)
  const next = { ...order, status, updatedAt: now }
  orders.set(orderId, next)
  return next
}

export function getOrder(orderId: string): Order | null {
  return orders.get(orderId) ?? null
}

export function listOrders(): Order[] {
  return [...orders.values()]
}

export function zeroMoney(currency: Money['currency'] = 'USD'): Money {
  return { amountCents: 0, currency }
}
