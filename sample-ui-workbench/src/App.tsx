import { CheckoutForm } from './checkout/CheckoutForm'
import { PromoBanner } from './components/PromoBanner'
import { ACTIVE_PROMOTIONS } from './pricing/promotions'
import type { OrderItem } from './orders/orderTypes'

const demoItems: OrderItem[] = [
  {
    sku: 'sku_atlas_tee',
    title: 'Atlas Tee',
    quantity: 2,
    unitPrice: { amountCents: 3200, currency: 'USD' },
  },
  {
    sku: 'sku_atlas_mug',
    title: 'Atlas Mug',
    quantity: 1,
    unitPrice: { amountCents: 1800, currency: 'USD' },
  },
]

export default function App() {
  const promo = ACTIVE_PROMOTIONS[0]!
  return (
    <main>
      <h1>Atlas Commerce</h1>
      <PromoBanner promotion={promo} />
      <CheckoutForm customerId="cust_demo" items={demoItems} />
    </main>
  )
}
