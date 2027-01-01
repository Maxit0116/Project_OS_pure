import type { Promotion } from '../pricing/promotions'

export function PromoBanner({ promotion }: { promotion: Promotion }) {
  return (
    <aside aria-label="Promotion">
      Use code <strong>{promotion.code}</strong> for {promotion.percentOff}% off.
    </aside>
  )
}
