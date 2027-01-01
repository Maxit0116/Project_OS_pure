import { useState } from 'react'
import type { OrderItem } from '../orders/orderTypes'
import { createOrder } from '../orders/orderService'
import { findPromotion } from '../pricing/promotions'
import { formatMoney } from '../lib/money'
import { quoteCart, applyBundleDiscount } from '../pricing/priceCalculator'

export interface CheckoutFormProps {
  customerId: string
  items: OrderItem[]
  onComplete?: (orderId: string) => void
}

export function CheckoutForm({ customerId, items, onComplete }: CheckoutFormProps) {
  const [promoCode, setPromoCode] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  let quote = quoteCart(
    items.map((item) => ({
      sku: item.sku,
      unitPrice: item.unitPrice,
      quantity: item.quantity,
    })),
  )
  const promo = promoCode ? findPromotion(promoCode) : null
  if (promo) quote = applyBundleDiscount(quote, promo.percentOff)

  async function submit() {
    setBusy(true)
    setError(null)
    try {
      const order = createOrder({ customerId, items })
      onComplete?.(order.id)
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Checkout failed')
    } finally {
      setBusy(false)
    }
  }

  return (
    <form
      onSubmit={(event) => {
        event.preventDefault()
        void submit()
      }}
      aria-label="Atlas checkout"
    >
      <h2>Checkout</h2>
      <p>Total: {formatMoney(quote.total)}</p>
      <label>
        Promo code
        <input value={promoCode} onChange={(e) => setPromoCode(e.target.value)} />
      </label>
      {error ? <p role="alert">{error}</p> : null}
      <button type="submit" disabled={busy || items.length === 0}>
        {busy ? 'Placing…' : 'Place order'}
      </button>
    </form>
  )
}
