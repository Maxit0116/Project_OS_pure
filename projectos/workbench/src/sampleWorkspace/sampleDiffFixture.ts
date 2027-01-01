import type { GeneratedDiff } from '@contracts/diff'

export const SAMPLE_DIFF_RUN_ID = 'run_atlas_checkout_pricing'

/** Multi-file interactive Diff Review fixture for Atlas Commerce (no dirty git tree required). */
export const SAMPLE_ATLAS_DIFF: GeneratedDiff = {
  runId: SAMPLE_DIFF_RUN_ID,
  summary:
    'Surface VIP stacking on checkout totals, keep ATLAS10 exclusive, and confirm orders with a notification.',
  files: [
    {
      path: 'src/checkout/CheckoutForm.tsx',
      changeType: 'modify',
      before: `import { useState } from 'react'
import { quoteCart } from '../pricing/priceCalculator'
import { formatMoney } from '../lib/money'

export function CheckoutForm() {
  const [promoCode, setPromoCode] = useState('')
  const quote = quoteCart([])
  return (
    <form>
      <p>Total: {formatMoney(quote.total)}</p>
      <input value={promoCode} onChange={(e) => setPromoCode(e.target.value)} />
    </form>
  )
}
`,
      after: `import { useState } from 'react'
import { quoteCart, applyBundleDiscount } from '../pricing/priceCalculator'
import { findPromotion } from '../pricing/promotions'
import { formatMoney } from '../lib/money'

export function CheckoutForm() {
  const [promoCode, setPromoCode] = useState('')
  let quote = quoteCart([])
  const promo = promoCode ? findPromotion(promoCode) : null
  if (promo) quote = applyBundleDiscount(quote, promo.percentOff)
  return (
    <form aria-label="Atlas checkout">
      <p>Total: {formatMoney(quote.total)}</p>
      <input value={promoCode} onChange={(e) => setPromoCode(e.target.value)} />
    </form>
  )
}
`,
    },
    {
      path: 'src/pricing/priceCalculator.ts',
      changeType: 'modify',
      before: `export function quoteCart(lines: Array<{ unitPrice: { amountCents: number }; quantity: number }>) {
  const subtotal = lines.reduce((sum, line) => sum + line.unitPrice.amountCents * line.quantity, 0)
  return { subtotal, total: subtotal }
}
`,
      after: `export function quoteCart(lines: Array<{ unitPrice: { amountCents: number; currency: string }; quantity: number }>) {
  const currency = lines[0]?.unitPrice.currency ?? 'USD'
  const subtotalCents = lines.reduce((sum, line) => sum + line.unitPrice.amountCents * line.quantity, 0)
  return {
    subtotal: { amountCents: subtotalCents, currency },
    discount: { amountCents: 0, currency },
    tax: { amountCents: 0, currency },
    total: { amountCents: subtotalCents, currency },
    lines,
  }
}

export function applyBundleDiscount(quote: ReturnType<typeof quoteCart>, percent: number) {
  const extra = Math.round(quote.subtotal.amountCents * (percent / 100))
  const discount = { amountCents: quote.discount.amountCents + extra, currency: quote.discount.currency }
  const taxable = Math.max(0, quote.subtotal.amountCents - discount.amountCents)
  return { ...quote, discount, total: { amountCents: taxable, currency: quote.total.currency } }
}
`,
    },
    {
      path: 'src/api/orders.ts',
      changeType: 'create',
      after: `import { createOrder } from '../orders/orderService'
import { enqueueNotification } from '../notifications/notificationService'

export function handleCreateOrder(req: { customerId: string; items: unknown[] }) {
  const order = createOrder(req as never)
  enqueueNotification({
    customerId: req.customerId,
    kind: 'order_confirmed',
    channel: 'email',
    title: 'Order confirmed',
    body: \`Atlas order \${order.id} confirmed.\`,
  })
  return { ok: true as const, order }
}
`,
    },
  ],
}
