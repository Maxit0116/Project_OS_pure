import { computeTotl } from "../billing/totals.js";
import { formatCents } from "../shared/money.js";

export function cartTotal(items) {
  return computeTotl(items);
}

export function cartLabel(items) {
  return formatCents(cartTotal(items));
}
