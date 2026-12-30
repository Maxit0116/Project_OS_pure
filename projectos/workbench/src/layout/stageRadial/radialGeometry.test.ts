import { describe, expect, it } from 'vitest'
import {
  anchorRatiosFromPoint,
  cartesianToPolar,
  clampExpandedDialCenter,
  clampHubPoint,
  defaultStageRadialAnchor,
  describeRoundedArcSector,
  hitPrimarySector,
  hitSecondaryAction,
  hitZoneForRadius,
  pointFromAnchorRatios,
  polarToCartesian,
  secondaryActionAngle,
  sectorAngleRange,
  sectorMidAngle,
  STAGE_RADIAL_R_CENTER,
  STAGE_RADIAL_R_PRIMARY_OUTER,
  STAGE_RADIAL_R_SECONDARY_OUTER,
  STAGE_RADIAL_SECTOR_COUNT,
} from './radialGeometry'

describe('radialGeometry', () => {
  it('converts polar ↔ cartesian with 0° at top', () => {
    const top = polarToCartesian(0, 0, 10, 0)
    expect(top.x).toBeCloseTo(0, 5)
    expect(top.y).toBeCloseTo(-10, 5)

    const right = polarToCartesian(0, 0, 10, 90)
    expect(right.x).toBeCloseTo(10, 5)
    expect(right.y).toBeCloseTo(0, 5)

    const polar = cartesianToPolar(10, 0)
    expect(polar.r).toBeCloseTo(10, 5)
    expect(polar.thetaDeg).toBeCloseTo(90, 5)
  })

  it('builds a closed SVG path for a rounded annular sector', () => {
    const path = describeRoundedArcSector(100, 100, 40, 70, 350, 40, 6)
    expect(path.startsWith('M ')).toBe(true)
    expect(path.includes('A ')).toBe(true)
    expect(path.endsWith('Z')).toBe(true)
    expect(path.length).toBeGreaterThan(40)
  })

  it('classifies polar hit zones by radius with no hub→ring dead band', () => {
    expect(hitZoneForRadius(STAGE_RADIAL_R_CENTER - 1)).toBe('center')
    // Seam just outside the hub counts as ring1 (continuous hover into sectors).
    expect(hitZoneForRadius(STAGE_RADIAL_R_CENTER + 0.5)).toBe('ring1')
    expect(hitZoneForRadius(STAGE_RADIAL_R_PRIMARY_OUTER - 1)).toBe('ring1')
    expect(hitZoneForRadius(STAGE_RADIAL_R_PRIMARY_OUTER + 1)).toBe('ring2')
    expect(hitZoneForRadius(STAGE_RADIAL_R_SECONDARY_OUTER + 1)).toBe('outside')
  })

  it('maps angles onto eight primary sectors with gap hysteresis', () => {
    expect(STAGE_RADIAL_SECTOR_COUNT).toBe(8)
    expect(sectorMidAngle(0)).toBe(0)
    expect(sectorMidAngle(2)).toBe(90)

    const { start, end } = sectorAngleRange(0)
    // Sector 0 straddles 0° (top): start wraps near 360, end is a small positive angle.
    expect(start).toBeGreaterThan(300)
    expect(end).toBeGreaterThan(0)
    expect(end).toBeLessThan(45)

    expect(hitPrimarySector(0)).toBe(0)
    expect(hitPrimarySector(45)).toBe(1)
    expect(hitPrimarySector(90)).toBe(2)

    // Gap between sector 0 and 1 (~22.5°) — keep locked sector under hysteresis.
    const gapAngle = 22.5
    expect(hitPrimarySector(gapAngle, 0)).toBe(0)
    expect(hitPrimarySector(gapAngle, 1)).toBe(1)
  })

  it('places secondary actions along a concentric arc', () => {
    expect(hitSecondaryAction(0, 0, 1)).toBe(0)
    expect(hitSecondaryAction(0, 0, 3)).toBe(1)
    // First secondary sits left of mid (angle wraps near 360).
    expect(secondaryActionAngle(0, 0, 3)).toBeGreaterThan(300)
    expect(secondaryActionAngle(0, 2, 3)).toBeGreaterThan(0)
    expect(secondaryActionAngle(0, 2, 3)).toBeLessThan(40)
    expect(hitSecondaryAction(180, 0, 3)).toBeNull()
  })

  it('elastically clamps expanded dial centers inside the viewport', () => {
    const viewport = { width: 800, height: 600 }
    const outer = STAGE_RADIAL_R_SECONDARY_OUTER
    const nearTop = clampExpandedDialCenter({ x: 400, y: 20 }, viewport, outer, 16)
    expect(nearTop.y).toBeGreaterThanOrEqual(outer + 16)
    expect(nearTop.x).toBe(400)

    const nearCorner = clampExpandedDialCenter({ x: 5, y: 5 }, viewport, outer, 16)
    expect(nearCorner.x).toBeGreaterThanOrEqual(outer + 16)
    expect(nearCorner.y).toBeGreaterThanOrEqual(outer + 16)

    const hub = clampHubPoint({ x: -10, y: 2000 }, viewport)
    expect(hub.x).toBeGreaterThan(0)
    expect(hub.y).toBeLessThan(viewport.height)
  })

  it('round-trips viewport-relative anchor ratios', () => {
    const viewport = { width: 1000, height: 500 }
    const defaults = defaultStageRadialAnchor(viewport)
    expect(defaults.x).toBeCloseTo(500, 5)
    expect(defaults.y).toBe(56)

    const ratios = anchorRatiosFromPoint(defaults, viewport)
    const restored = pointFromAnchorRatios(ratios, viewport)
    expect(restored.x).toBeCloseTo(defaults.x, 5)
    expect(restored.y).toBeCloseTo(defaults.y, 5)
  })
})
