import { createId } from '../lib/ids'
import { reserveStock, type Reservation } from './stockLedger'

export function reserveForOrder(
  orderId: string,
  items: Array<{ sku: string; quantity: number }>,
  createdAt = new Date().toISOString(),
): Reservation[] {
  return items.map((item) =>
    reserveStock({
      id: createId('rsv'),
      sku: item.sku,
      quantity: item.quantity,
      orderId,
      createdAt,
    }),
  )
}
