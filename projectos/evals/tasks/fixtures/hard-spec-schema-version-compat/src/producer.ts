import type { MoneyV2 } from "./schema.ts";
import { toV2 } from "./compat.ts";

export class Producer {
  /** BUG: emits v2 but leaves amountMinor from float floor path via toV2. */
  publish(id: string, amountMajor: number, currency: string): MoneyV2 {
    return toV2({ version: 1, id, amount: amountMajor, currency });
  }
}
