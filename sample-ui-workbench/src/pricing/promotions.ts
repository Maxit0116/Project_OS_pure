export interface Promotion {
  id: string
  code: string
  percentOff: number
  startsAt: string
  endsAt: string
  stackable: boolean
}

export const ACTIVE_PROMOTIONS: Promotion[] = [
  {
    id: 'promo_spring_ship',
    code: 'ATLAS10',
    percentOff: 10,
    startsAt: '2026-11-01T00:00:00.000Z',
    endsAt: '2027-03-01T00:00:00.000Z',
    stackable: false,
  },
  {
    id: 'promo_vip',
    code: 'VIP15',
    percentOff: 15,
    startsAt: '2026-10-01T00:00:00.000Z',
    endsAt: '2027-01-31T00:00:00.000Z',
    stackable: true,
  },
]

export function findPromotion(code: string, at = new Date()): Promotion | null {
  const normalized = code.trim().toUpperCase()
  const iso = at.toISOString()
  return (
    ACTIVE_PROMOTIONS.find(
      (p) => p.code === normalized && p.startsAt <= iso && p.endsAt >= iso,
    ) ?? null
  )
}
