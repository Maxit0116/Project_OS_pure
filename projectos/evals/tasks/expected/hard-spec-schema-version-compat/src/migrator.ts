import type { Money, MoneyV2 } from "./schema.ts";
import { toV2 } from "./compat.ts";

export function migrateAll(rows: Money[]): MoneyV2[] {
  return rows.map((row) => toV2(row));
}
