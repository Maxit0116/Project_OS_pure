import type { MoneyV2 } from "./schema.ts";
import { normalizeCurrency } from "./compat.ts";

export class Producer {
  publish(id: string, amountMajor: number, currency: string): MoneyV2 {
    return {
      version: 2,
      id,
      amountMinor: Math.round(amountMajor * 100),
      currency: normalizeCurrency(currency),
    };
  }
}
