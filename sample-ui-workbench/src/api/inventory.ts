import { listStock, upsertStock, available } from '../inventory/stockLedger'

export function handleListInventory() {
  return { ok: true as const, stock: listStock() }
}

export function handleUpsertStock(input: {
  sku: string
  onHand: number
  reserved?: number
  warehouseId: string
}) {
  upsertStock({
    sku: input.sku,
    onHand: input.onHand,
    reserved: input.reserved ?? 0,
    warehouseId: input.warehouseId,
  })
  return { ok: true as const, available: available(input.sku) }
}
