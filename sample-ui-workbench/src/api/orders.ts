import { createOrder, getOrder, listOrders, transitionOrder } from '../orders/orderService'
import type { OrderItem } from '../orders/orderTypes'
import { enqueueNotification } from '../notifications/notificationService'

export interface CreateOrderRequest {
  customerId: string
  items: OrderItem[]
}

export function handleCreateOrder(req: CreateOrderRequest) {
  const order = createOrder(req)
  enqueueNotification({
    customerId: req.customerId,
    kind: 'order_confirmed',
    channel: 'email',
    title: 'Order confirmed',
    body: `Atlas order ${order.id} is confirmed for ${order.total.amountCents / 100} ${order.total.currency}.`,
  })
  return { ok: true as const, order }
}

export function handleGetOrder(orderId: string) {
  const order = getOrder(orderId)
  if (!order) return { ok: false as const, error: 'not_found' }
  return { ok: true as const, order }
}

export function handleListOrders() {
  return { ok: true as const, orders: listOrders() }
}

export function handleMarkPaid(orderId: string) {
  const order = transitionOrder(orderId, 'paid')
  return { ok: true as const, order }
}
