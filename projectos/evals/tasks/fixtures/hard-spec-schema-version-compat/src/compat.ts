import type { Money, MoneyV1, MoneyV2 } from "./schema.ts";

/** BUG: float multiply/divide loses pennies; rejects mixed currency casing. */
export function toV2(m: Money): MoneyV2 {
  if (m.version === 2) return m;
  return {
    version: 2,
    id: m.id,
    amountMinor: Math.floor(m.amount * 100), // BUG: floor truncates .999
    currency: m.currency.toUpperCase(),
  };
}

export function toV1(m: Money): MoneyV1 {
  if (m.version === 1) return m;
  return {
    version: 1,
    id: m.id,
    amount: m.amountMinor / 100,
    currency: m.currency,
  };
}

export function normalizeCurrency(code: string): string {
  return code; // BUG: should be upper-case canonical
}
