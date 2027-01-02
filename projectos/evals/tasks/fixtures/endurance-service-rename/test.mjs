import {
  cartTotal,
  cartLabel,
  formatCents,
  summarizeOrder,
} from "./src/index.js";

const items = [{ price: 100 }, { price: 250 }];
const total = cartTotal(items);
if (total !== 350) {
  console.error("bad total", total);
  process.exit(1);
}
if (cartLabel(items) !== "$3.50") {
  console.error("bad label", cartLabel(items));
  process.exit(1);
}
if (formatCents(350) !== "$3.50") {
  console.error("bad formatCents");
  process.exit(1);
}
const summary = summarizeOrder(items);
if (summary.total !== 350 || summary.raw !== 350 || summary.label !== "$3.50") {
  console.error("bad summary", summary);
  process.exit(1);
}
console.log("pass");
