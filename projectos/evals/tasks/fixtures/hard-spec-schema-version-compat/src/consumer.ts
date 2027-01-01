import type { Money, MoneyV2 } from "./schema.ts";
import { isV2 } from "./schema.ts";

/**
 * BUG: only accepts v2; rejects v1 payloads that dual-read must support.
 */
export function consume(m: Money): MoneyV2 {
  if (!isV2(m)) throw new Error("legacy unsupported");
  return m;
}
