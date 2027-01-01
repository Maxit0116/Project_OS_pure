export interface StockLevel {
  sku: string
  onHand: number
  reserved: number
  warehouseId: string
}

export interface Reservation {
  id: string
  sku: string
  quantity: number
  orderId: string
  createdAt: string
}

const levels = new Map<string, StockLevel>()

export function upsertStock(level: StockLevel): void {
  levels.set(level.sku, level)
}

export function available(sku: string): number {
  const row = levels.get(sku)
  if (!row) return 0
  return Math.max(0, row.onHand - row.reserved)
}

export function reserveStock(input: {
  id: string
  sku: string
  quantity: number
  orderId: string
  createdAt: string
}): Reservation {
  const row = levels.get(input.sku)
  if (!row) throw new Error(`Unknown SKU ${input.sku}`)
  if (available(input.sku) < input.quantity) {
    throw new Error(`Insufficient stock for ${input.sku}`)
  }
  row.reserved += input.quantity
  levels.set(input.sku, row)
  return {
    id: input.id,
    sku: input.sku,
    quantity: input.quantity,
    orderId: input.orderId,
    createdAt: input.createdAt,
  }
}

export function listStock(): StockLevel[] {
  return [...levels.values()]
}
