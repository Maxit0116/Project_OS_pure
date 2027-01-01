import { quoteCart, type PriceLine } from '../pricing/priceCalculator'
import { findPromotion } from '../pricing/promotions'
import { applyBundleDiscount } from '../pricing/priceCalculator'

export function handleQuote(input: { lines: PriceLine[]; promoCode?: string }) {
  let quote = quoteCart(input.lines)
  if (input.promoCode) {
    const promo = findPromotion(input.promoCode)
    if (promo) quote = applyBundleDiscount(quote, promo.percentOff)
  }
  return { ok: true as const, quote }
}
