import { describe, expect, it } from 'vitest'
import {
  anchorRatiosFromPoint,
  angularHalfGapDeg,
  cartesianToPolar,
  clampExpandedDialCenter,
  clampHubPoint,
  defaultStageRadialAnchor,
  describeArcSectorSelectFrame,
  describeRoundedArcSector,
  hitPrimarySector,
  hitSecondaryAction,
  hitZoneForRadius,
  pointFromAnchorRatios,
  polarToCartesian,
  secondaryActionAngle,
  secondarySubArcRange,
  sectorAngleRange,
  sectorMidAngle,
  STAGE_RADIAL_GAP_HALF_DEG,
  STAGE_RADIAL_GAP_PX,
  STAGE_RADIAL_PRIMARY_MID_R,
  STAGE_RADIAL_R_CENTER,
  STAGE_RADIAL_R_PRIMARY_INNER,
  STAGE_RADIAL_R_PRIMARY_OUTER,
  STAGE_RADIAL_R_SECONDARY_INNER,
  STAGE_RADIAL_R_SECONDARY_OUTER,
  STAGE_RADIAL_SELECT_OUTSET_PX,
  STAGE_RADIAL_SECONDARY_GAP_HALF_DEG,
  STAGE_RADIAL_SECONDARY_MID_R,
  STAGE_RADIAL_SECTOR_COUNT,
} from './radialGeometry'

function normalizeAngle(deg: number): number {
  let value = deg % 360
  if (value < 0) value += 360
  return value
}

/** Chord length (px) of a full angular gap at a given mid-radius. */
function visualGapAtMidRadius(halfGapDeg: number, midRadius: number): number {
  return 2 * midRadius * Math.sin((halfGapDeg * Math.PI) / 180)
}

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

  it('builds a wrapping select frame outside the sector / ring path', () => {
    expect(STAGE_RADIAL_SELECT_OUTSET_PX).toBeGreaterThan(0)
    const sector = describeRoundedArcSector(160, 160, 60, 114, 350, 40, 8)
    const frame = describeArcSectorSelectFrame(160, 160, 60, 114, 350, 40, 8)
    expect(frame.startsWith('M ')).toBe(true)
    expect(frame.endsWith('Z')).toBe(true)
    expect(frame).not.toBe(sector)

    const ring = describeRoundedArcSector(160, 160, 122, 162, 10, 40, 6)
    const ringFrame = describeArcSectorSelectFrame(160, 160, 122, 162, 10, 40, 6)
    expect(ringFrame.startsWith('M ')).toBe(true)
    expect(ringFrame.endsWith('Z')).toBe(true)
    expect(ringFrame).not.toBe(ring)
  })

  it('enforces a single unified STAGE_RADIAL_GAP_PX across all four boundaries', () => {
    expect(STAGE_RADIAL_GAP_PX).toBe(8)

    // 1. Hub outer ↔ primary inner
    expect(STAGE_RADIAL_R_PRIMARY_INNER - STAGE_RADIAL_R_CENTER).toBe(STAGE_RADIAL_GAP_PX)

    // 2. Primary outer ↔ secondary inner
    expect(STAGE_RADIAL_R_SECONDARY_INNER - STAGE_RADIAL_R_PRIMARY_OUTER).toBe(
      STAGE_RADIAL_GAP_PX,
    )

    // 3. Adjacent primary sectors — visual channel ≈ GAP at mid-radius
    expect(STAGE_RADIAL_GAP_HALF_DEG).toBeCloseTo(
      angularHalfGapDeg(STAGE_RADIAL_PRIMARY_MID_R, STAGE_RADIAL_GAP_PX),
      8,
    )
    expect(
      visualGapAtMidRadius(STAGE_RADIAL_GAP_HALF_DEG, STAGE_RADIAL_PRIMARY_MID_R),
    ).toBeCloseTo(STAGE_RADIAL_GAP_PX, 10)

    // 4. Adjacent secondary sub-arcs — matching visual channel
    expect(STAGE_RADIAL_SECONDARY_GAP_HALF_DEG).toBeCloseTo(
      angularHalfGapDeg(STAGE_RADIAL_SECONDARY_MID_R, STAGE_RADIAL_GAP_PX),
      8,
    )
    expect(
      visualGapAtMidRadius(STAGE_RADIAL_SECONDARY_GAP_HALF_DEG, STAGE_RADIAL_SECONDARY_MID_R),
    ).toBeCloseTo(STAGE_RADIAL_GAP_PX, 10)
  })

  it('classifies polar hit zones so GAP channels are not dead bands', () => {
    expect(hitZoneForRadius(STAGE_RADIAL_R_CENTER - 1)).toBe('center')
    // Hub→primary GAP counts as ring1 (continuous hover into sectors).
    expect(hitZoneForRadius(STAGE_RADIAL_R_CENTER + 0.5)).toBe('ring1')
    expect(
      hitZoneForRadius(
        (STAGE_RADIAL_R_CENTER + STAGE_RADIAL_R_PRIMARY_INNER) / 2,
      ),
    ).toBe('ring1')
    expect(hitZoneForRadius(STAGE_RADIAL_R_PRIMARY_OUTER - 1)).toBe('ring1')
    // Primary→secondary GAP counts as ring2.
    expect(
      hitZoneForRadius(
        (STAGE_RADIAL_R_PRIMARY_OUTER + STAGE_RADIAL_R_SECONDARY_INNER) / 2,
      ),
    ).toBe('ring2')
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

  it('subdivides secondary sub-arcs so combined span equals parent [start, end]', () => {
    for (const sectorIndex of [0, 1, 4, 5]) {
      for (const count of [2, 3, 4]) {
        const parent = sectorAngleRange(sectorIndex)
        const parentSpan = normalizeAngle(parent.end - parent.start)
        const first = secondarySubArcRange(sectorIndex, 0, count)!
        const last = secondarySubArcRange(sectorIndex, count - 1, count)!

        expect(first.start).toBeCloseTo(parent.start, 5)
        expect(last.end).toBeCloseTo(parent.end, 5)

        // Gaps between adjacent sub-arcs are positive; total covered
        // angles + gaps reconstruct the parent span.
        let covered = 0
        for (let i = 0; i < count; i += 1) {
          const range = secondarySubArcRange(sectorIndex, i, count)!
          covered += normalizeAngle(range.end - range.start)
          if (i < count - 1) {
            const next = secondarySubArcRange(sectorIndex, i + 1, count)!
            const gap = normalizeAngle(next.start - range.end)
            expect(gap).toBeGreaterThan(0)
            // Visual gap at secondary mid-radius ≈ STAGE_RADIAL_GAP_PX
            expect(visualGapAtMidRadius(gap / 2, STAGE_RADIAL_SECONDARY_MID_R)).toBeCloseTo(
              STAGE_RADIAL_GAP_PX,
              8,
            )
            covered += gap
          }
        }
        expect(covered).toBeCloseTo(parentSpan, 5)
      }
    }
  })

  it('places / hits secondary actions inside the parent sector angle', () => {
    expect(hitSecondaryAction(0, 0, 1)).toBe(0)
    // Mid of sector 0 → middle of three sub-arcs
    expect(hitSecondaryAction(0, 0, 3)).toBe(1)

    const firstAngle = secondaryActionAngle(0, 0, 3)
    const lastAngle = secondaryActionAngle(0, 2, 3)
    expect(firstAngle).toBeGreaterThan(300)
    expect(lastAngle).toBeGreaterThan(0)
    expect(lastAngle).toBeLessThan(40)

    expect(hitSecondaryAction(firstAngle, 0, 3)).toBe(0)
    expect(hitSecondaryAction(lastAngle, 0, 3)).toBe(2)
    // Far outside the parent sector → null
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
