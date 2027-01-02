import type { Money, MoneyV2 } from "./schema.ts";
import { toV2 } from "./compat.ts";

/**
 * BUG: skips rows with version===2 without normalizing currency;
 * double-migrates amountMinor when given already-partial objects.
 */
export function migrateAll(rows: Money[]): MoneyV2[] {
  return rows.map((row) => {
    if (row.version === 2) return row;
    const v2 = toV2(row);
    // BUG: applies floor conversion twice via amountMajor path
    return toV2({
      version: 1,
      id: v2.id,
      amount: v2.amountMinor / 100,
      currency: v2.currency,
    });
  });
}
