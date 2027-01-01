import type { Money } from '../lib/money'
import { addMoney } from '../lib/money'

export interface PriceLine {
  sku: string
  unitPrice: Money
  quantity: number
  promoPercent?: number
}

export interface PriceQuote {
  subtotal: Money
  discount: Money
  tax: Money
  total: Money
  lines: PriceLine[]
}

const TAX_BPS = 825 // 8.25%

export function quoteCart(lines: PriceLine[]): PriceQuote {
  if (lines.length === 0) {
    const zero: Money = { amountCents: 0, currency: 'USD' }
    return { subtotal: zero, discount: zero, tax: zero, total: zero, lines }
  }
  const currency = lines[0]!.unitPrice.currency
  let subtotalCents = 0
  let discountCents = 0
  for (const line of lines) {
    const lineTotal = line.unitPrice.amountCents * line.quantity
    subtotalCents += lineTotal
    if (line.promoPercent && line.promoPercent > 0) {
      discountCents += Math.round(lineTotal * (line.promoPercent / 100))
    }
  }
  const taxable = Math.max(0, subtotalCents - discountCents)
  const taxCents = Math.round((taxable * TAX_BPS) / 10_000)
  return {
    lines,
    subtotal: { amountCents: subtotalCents, currency },
    discount: { amountCents: discountCents, currency },
    tax: { amountCents: taxCents, currency },
    total: { amountCents: taxable + taxCents, currency },
  }
}

export function applyBundleDiscount(quote: PriceQuote, percent: number): PriceQuote {
  const extra = Math.round(quote.subtotal.amountCents * (percent / 100))
  const discount = addMoney(quote.discount, {
    amountCents: extra,
    currency: quote.discount.currency,
  })
  const taxable = Math.max(0, quote.subtotal.amountCents - discount.amountCents)
  const taxCents = Math.round((taxable * TAX_BPS) / 10_000)
  return {
    ...quote,
    discount,
    tax: { amountCents: taxCents, currency: quote.tax.currency },
    total: { amountCents: taxable + taxCents, currency: quote.total.currency },
  }
}
