import type { Money } from '../lib/money'

export type OrderStatus =
  | 'draft'
  | 'pending_payment'
  | 'paid'
  | 'fulfilling'
  | 'shipped'
  | 'cancelled'

export interface OrderItem {
  sku: string
  title: string
  quantity: number
  unitPrice: Money
}

export interface Order {
  id: string
  customerId: string
  status: OrderStatus
  items: OrderItem[]
  total: Money
  createdAt: string
  updatedAt: string
}
