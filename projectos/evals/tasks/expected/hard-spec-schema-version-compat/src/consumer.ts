import type { Money, MoneyV2 } from "./schema.ts";
import { toV2 } from "./compat.ts";

export function consume(m: Money): MoneyV2 {
  return toV2(m);
}
