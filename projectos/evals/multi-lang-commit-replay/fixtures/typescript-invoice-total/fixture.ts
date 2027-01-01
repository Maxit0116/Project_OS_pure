import type { CommitReplayFixtureDefinition } from "../../types.js";

/**
 * Multi-file TS bug: order discount is applied after tax instead of before,
 * and `sumLineTaxes` invents extra taxable units.
 */
const TSCONFIG = `${JSON.stringify(
  {
    compilerOptions: {
      target: "ES2022",
      module: "ESNext",
      moduleResolution: "bundler",
      strict: true,
      noEmit: true,
      skipLibCheck: true,
      allowImportingTsExtensions: true,
      lib: ["ES2022"],
    },
    include: ["src/**/*.ts"],
  },
  null,
  2,
)}\n`;

const parentFiles: Record<string, string> = {
  "package.json": `${JSON.stringify(
    {
      name: "invoice-total",
      private: true,
      type: "module",
    },
    null,
    2,
  )}\n`,
  // Present for both Baseline + Candidate DiffVerifier fairness — do not edit.
  "tsconfig.json": TSCONFIG,
  "src/pricing.ts": `export function applyDiscount(subtotal: number, discountRate: number): number {
  if (discountRate < 0 || discountRate > 1) {
    throw new Error("discountRate out of range");
  }
  return subtotal * (1 - discountRate);
}

export function taxOn(amount: number, taxRate: number): number {
  if (taxRate < 0) throw new Error("taxRate must be >= 0");
  return amount * taxRate;
}
`,
  "src/invoice.ts": `import { applyDiscount, taxOn } from "./pricing.ts";

export type LineItem = {
  sku: string;
  unitPrice: number;
  quantity: number;
};

export type InvoiceInput = {
  lines: LineItem[];
  discountRate: number;
  taxRate: number;
  shipping: number;
};

export type InvoiceTotal = {
  subtotal: number;
  discount: number;
  taxable: number;
  tax: number;
  shipping: number;
  total: number;
};

export function lineSubtotal(lines: LineItem[]): number {
  return lines.reduce((sum, line) => sum + line.unitPrice * line.quantity, 0);
}

export function sumLineTaxes(lines: LineItem[], taxRate: number): number {
  // BUG: taxes each line AND also invents extra taxable units.
  let tax = 0;
  for (const line of lines) {
    tax += taxOn(line.unitPrice * line.quantity, taxRate);
  }
  tax += taxOn(lines.length, taxRate);
  return tax;
}

export function computeInvoiceTotal(input: InvoiceInput): InvoiceTotal {
  const subtotal = lineSubtotal(input.lines);
  // BUG: tax first, then discount — discount should reduce taxable base.
  const tax = taxOn(subtotal, input.taxRate) + taxOn(input.shipping, input.taxRate);
  const discounted = applyDiscount(subtotal + tax, input.discountRate);
  const total = discounted + input.shipping;
  return {
    subtotal,
    discount: subtotal - applyDiscount(subtotal, input.discountRate),
    taxable: subtotal,
    tax,
    shipping: input.shipping,
    total,
  };
}
`,
  "src/index.ts": `export {
  computeInvoiceTotal,
  lineSubtotal,
  sumLineTaxes,
  type InvoiceInput,
  type InvoiceTotal,
  type LineItem,
} from "./invoice.ts";
export { applyDiscount, taxOn } from "./pricing.ts";
`,
};

const fixFiles: Record<string, string> = {
  ...parentFiles,
  "src/invoice.ts": `import { applyDiscount, taxOn } from "./pricing.ts";

export type LineItem = {
  sku: string;
  unitPrice: number;
  quantity: number;
};

export type InvoiceInput = {
  lines: LineItem[];
  discountRate: number;
  taxRate: number;
  shipping: number;
};

export type InvoiceTotal = {
  subtotal: number;
  discount: number;
  taxable: number;
  tax: number;
  shipping: number;
  total: number;
};

export function lineSubtotal(lines: LineItem[]): number {
  return lines.reduce((sum, line) => sum + line.unitPrice * line.quantity, 0);
}

export function sumLineTaxes(lines: LineItem[], taxRate: number): number {
  let tax = 0;
  for (const line of lines) {
    tax += taxOn(line.unitPrice * line.quantity, taxRate);
  }
  return tax;
}

export function computeInvoiceTotal(input: InvoiceInput): InvoiceTotal {
  const subtotal = lineSubtotal(input.lines);
  const discounted = applyDiscount(subtotal, input.discountRate);
  const discount = subtotal - discounted;
  const taxable = discounted;
  const tax = taxOn(taxable, input.taxRate) + taxOn(input.shipping, input.taxRate);
  const total = taxable + tax + input.shipping;
  return {
    subtotal,
    discount,
    taxable,
    tax,
    shipping: input.shipping,
    total,
  };
}
`,
  "test/verify.ts": `import assert from "node:assert/strict";
import test from "node:test";
import { computeInvoiceTotal, sumLineTaxes } from "../src/invoice.ts";

test("discount applies before tax", () => {
  const result = computeInvoiceTotal({
    lines: [
      { sku: "a", unitPrice: 100, quantity: 1 },
      { sku: "b", unitPrice: 50, quantity: 2 },
    ],
    discountRate: 0.1,
    taxRate: 0.1,
    shipping: 10,
  });
  // subtotal=200, discounted=180, tax=18+1=19, total=180+19+10=209
  assert.equal(result.subtotal, 200);
  assert.equal(result.discount, 20);
  assert.equal(result.taxable, 180);
  assert.equal(result.tax, 19);
  assert.equal(result.total, 209);
});

test("sumLineTaxes has no bogus padding", () => {
  const tax = sumLineTaxes(
    [
      { sku: "a", unitPrice: 10, quantity: 2 },
      { sku: "b", unitPrice: 5, quantity: 1 },
    ],
    0.2,
  );
  assert.equal(tax, 5);
});
`,
};

export const typescriptInvoiceTotalFixture: CommitReplayFixtureDefinition = {
  id: "typescript-invoice-total",
  name: "TypeScript invoice total (discount/tax order)",
  language: "typescript",
  prompt:
    "Orders are overcharged. Discounts should reduce the taxable merchandise base before tax, shipping remains taxable once, and per-line tax helpers must not invent extra taxable units. Fix the invoice math in src/ so verification passes. The workspace already has a valid package.json and tsconfig.json — leave both untouched; verification uses node --experimental-strip-types (no npm install / package edits).",
  requiredBinaries: ["node"],
  verify: {
    command: "node",
    args: ["--experimental-strip-types", "--test", "test/verify.ts"],
    timeoutMs: 30_000,
  },
  testPathGlobs: ["test/**"],
  mustNotTouchPaths: ["package.json", "tsconfig.json"],
  parentFiles,
  fixFiles,
};
