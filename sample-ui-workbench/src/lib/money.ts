export type CurrencyCode = 'USD' | 'EUR' | 'GBP'

export interface Money {
  amountCents: number
  currency: CurrencyCode
}

export function formatMoney(money: Money): string {
  const value = money.amountCents / 100
  return new Intl.NumberFormat('en-US', {
    style: 'currency',
    currency: money.currency,
  }).format(value)
}

export function addMoney(a: Money, b: Money): Money {
  if (a.currency !== b.currency) {
    throw new Error(`Currency mismatch: ${a.currency} vs ${b.currency}`)
  }
  return { amountCents: a.amountCents + b.amountCents, currency: a.currency }
}
