import type { Money, MoneyV1, MoneyV2 } from "./schema.ts";

export function normalizeCurrency(code: string): string {
  return code.trim().toUpperCase();
}

export function toV2(m: Money): MoneyV2 {
  if (m.version === 2) {
    return { ...m, currency: normalizeCurrency(m.currency) };
  }
  return {
    version: 2,
    id: m.id,
    amountMinor: Math.round(m.amount * 100),
    currency: normalizeCurrency(m.currency),
  };
}

export function toV1(m: Money): MoneyV1 {
  if (m.version === 1) {
    return { ...m, currency: normalizeCurrency(m.currency) };
  }
  return {
    version: 1,
    id: m.id,
    amount: m.amountMinor / 100,
    currency: normalizeCurrency(m.currency),
  };
}
