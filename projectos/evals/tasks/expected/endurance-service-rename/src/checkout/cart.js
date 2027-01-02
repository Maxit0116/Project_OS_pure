import { computeTotal } from "../billing/totals.js";
import { formatCents } from "../shared/money.js";

export function cartTotal(items) {
  return computeTotal(items);
}

export function cartLabel(items) {
  return formatCents(cartTotal(items));
}
