/** Pure geometry helpers for the floating Stage Radial dial. */

export const STAGE_RADIAL_SECTOR_COUNT = 8
/** Degrees per primary sector before gap. */
export const STAGE_RADIAL_SECTOR_SPAN_DEG = 360 / STAGE_RADIAL_SECTOR_COUNT

/**
 * Single unified visual gap (px) enforced across:
 * 1. hub outer edge ↔ primary inner edge
 * 2. adjacent primary sectors (angular channel at mid-radius)
 * 3. primary outer edge ↔ secondary inner edge
 * 4. adjacent secondary sub-arcs (angular channel at mid-radius)
 */
export const STAGE_RADIAL_GAP_PX = 8

/** Angular hysteresis (deg) to avoid flicker across sector gaps. */
export const STAGE_RADIAL_ANGULAR_HYSTERESIS_DEG = 3

/** Center hub visual radius (matches `.centerHub` half-size). */
export const STAGE_RADIAL_R_CENTER = 52

/** Primary ring — inner edge sits exactly GAP outside the hub. */
export const STAGE_RADIAL_R_PRIMARY_INNER = STAGE_RADIAL_R_CENTER + STAGE_RADIAL_GAP_PX
/** Primary ring outer edge (airy wedge thickness). */
export const STAGE_RADIAL_R_PRIMARY_OUTER = 114
/** Secondary ring — inner edge sits exactly GAP outside the primary outer edge. */
export const STAGE_RADIAL_R_SECONDARY_INNER = STAGE_RADIAL_R_PRIMARY_OUTER + STAGE_RADIAL_GAP_PX
export const STAGE_RADIAL_R_SECONDARY_OUTER = 162
/** Decorative dashed track sits in the primary↔secondary channel. */
export const STAGE_RADIAL_R_DASH_TRACK =
  STAGE_RADIAL_R_PRIMARY_OUTER + STAGE_RADIAL_GAP_PX / 2

/** Mid-radius used to convert the pixel GAP into an angular half-gap. */
export const STAGE_RADIAL_PRIMARY_MID_R =
  (STAGE_RADIAL_R_PRIMARY_INNER + STAGE_RADIAL_R_PRIMARY_OUTER) / 2
export const STAGE_RADIAL_SECONDARY_MID_R =
  (STAGE_RADIAL_R_SECONDARY_INNER + STAGE_RADIAL_R_SECONDARY_OUTER) / 2

/**
 * Half of the angular channel that yields a `gapPx` chord (visual gap) at
 * `midRadius`. Carved evenly from each neighboring arc edge.
 *
 * Chord identity: `gapPx = 2 * midRadius * sin(halfGapRad)`.
 */
export function angularHalfGapDeg(
  midRadius: number,
  gapPx: number = STAGE_RADIAL_GAP_PX,
): number {
  if (midRadius <= 0) return 0
  const ratio = Math.min(1, Math.max(0, gapPx / (2 * midRadius)))
  return (Math.asin(ratio) * 180) / Math.PI
}

/** Angular half-gap between adjacent primary sectors. */
export const STAGE_RADIAL_GAP_HALF_DEG = angularHalfGapDeg(STAGE_RADIAL_PRIMARY_MID_R)
/** Angular half-gap between adjacent secondary sub-arcs. */
export const STAGE_RADIAL_SECONDARY_GAP_HALF_DEG = angularHalfGapDeg(
  STAGE_RADIAL_SECONDARY_MID_R,
)

/** Keep expanded dial this far inside the viewport edge. */
export const STAGE_RADIAL_EDGE_MARGIN = 16

export type PolarHitZone = 'center' | 'ring1' | 'ring2' | 'outside'

export interface PolarPoint {
  r: number
  thetaDeg: number
}

export interface Point {
  x: number
  y: number
}

export interface ViewportSize {
  width: number
  height: number
}

export interface AnchorRatios {
  rx: number
  ry: number
}

/** Convert polar angle (0° = top, clockwise) to cartesian relative to center. */
export function polarToCartesian(
  cx: number,
  cy: number,
  radius: number,
  angleDeg: number,
): Point {
  const rad = ((angleDeg - 90) * Math.PI) / 180
  return {
    x: cx + radius * Math.cos(rad),
    y: cy + radius * Math.sin(rad),
  }
}

/** Pointer offset → polar coords (0° at top, clockwise 0–360). */
export function cartesianToPolar(dx: number, dy: number): PolarPoint {
  const r = Math.hypot(dx, dy)
  let thetaDeg = (Math.atan2(dx, -dy) * 180) / Math.PI
  if (thetaDeg < 0) thetaDeg += 360
  return { r, thetaDeg }
}

function normalizeAngle(deg: number): number {
  let value = deg % 360
  if (value < 0) value += 360
  return value
}

function shortestAngleDelta(from: number, to: number): number {
  let delta = normalizeAngle(to) - normalizeAngle(from)
  if (delta > 180) delta -= 360
  if (delta < -180) delta += 360
  return delta
}

/** Inclusive start / exclusive end for a primary sector's active arc (gap removed). */
export function sectorAngleRange(sectorIndex: number): { start: number; end: number } {
  const mid = sectorIndex * STAGE_RADIAL_SECTOR_SPAN_DEG
  const half = STAGE_RADIAL_SECTOR_SPAN_DEG / 2 - STAGE_RADIAL_GAP_HALF_DEG
  return {
    start: normalizeAngle(mid - half),
    end: normalizeAngle(mid + half),
  }
}

export function sectorMidAngle(sectorIndex: number): number {
  return normalizeAngle(sectorIndex * STAGE_RADIAL_SECTOR_SPAN_DEG)
}

function angleInSector(thetaDeg: number, sectorIndex: number): boolean {
  const { start, end } = sectorAngleRange(sectorIndex)
  const t = normalizeAngle(thetaDeg)
  if (start <= end) return t >= start && t < end
  return t >= start || t < end
}

/**
 * Build an SVG path for a thick annular sector with rounded corners.
 * Angles are degrees with 0° at top, clockwise positive.
 */
export function describeRoundedArcSector(
  cx: number,
  cy: number,
  rInner: number,
  rOuter: number,
  startAngle: number,
  endAngle: number,
  cornerRadius = 8,
): string {
  const sweep = normalizeAngle(endAngle - startAngle)
  if (sweep <= 0.01 || rOuter <= rInner) return ''

  const maxCorner = Math.min(
    cornerRadius,
    (rOuter - rInner) / 2 - 0.5,
    (sweep * Math.PI * rInner) / 180 / 2,
  )
  const cr = Math.max(0, maxCorner)
  if (cr < 0.5) {
    const p0 = polarToCartesian(cx, cy, rOuter, startAngle)
    const p1 = polarToCartesian(cx, cy, rOuter, endAngle)
    const p2 = polarToCartesian(cx, cy, rInner, endAngle)
    const p3 = polarToCartesian(cx, cy, rInner, startAngle)
    const large = sweep > 180 ? 1 : 0
    return [
      `M ${p0.x} ${p0.y}`,
      `A ${rOuter} ${rOuter} 0 ${large} 1 ${p1.x} ${p1.y}`,
      `L ${p2.x} ${p2.y}`,
      `A ${rInner} ${rInner} 0 ${large} 0 ${p3.x} ${p3.y}`,
      'Z',
    ].join(' ')
  }

  const outerInset = (cr / rOuter) * (180 / Math.PI)
  const innerInset = (cr / rInner) * (180 / Math.PI)
  const oStart = startAngle + outerInset
  const oEnd = endAngle - outerInset
  const iStart = startAngle + innerInset
  const iEnd = endAngle - innerInset
  const outerSweep = normalizeAngle(oEnd - oStart)
  const innerSweep = normalizeAngle(iEnd - iStart)
  const largeOuter = outerSweep > 180 ? 1 : 0
  const largeInner = innerSweep > 180 ? 1 : 0

  const a = polarToCartesian(cx, cy, rOuter, oStart)
  const b = polarToCartesian(cx, cy, rOuter, oEnd)
  const c = polarToCartesian(cx, cy, rInner, iEnd)
  const d = polarToCartesian(cx, cy, rInner, iStart)

  const startOuterJoin = polarToCartesian(cx, cy, rOuter - cr, startAngle)
  const endOuterJoin = polarToCartesian(cx, cy, rOuter - cr, endAngle)
  const endInnerJoin = polarToCartesian(cx, cy, rInner + cr, endAngle)
  const startInnerJoin = polarToCartesian(cx, cy, rInner + cr, startAngle)

  return [
    `M ${startOuterJoin.x} ${startOuterJoin.y}`,
    `A ${cr} ${cr} 0 0 1 ${a.x} ${a.y}`,
    `A ${rOuter} ${rOuter} 0 ${largeOuter} 1 ${b.x} ${b.y}`,
    `A ${cr} ${cr} 0 0 1 ${endOuterJoin.x} ${endOuterJoin.y}`,
    `L ${endInnerJoin.x} ${endInnerJoin.y}`,
    `A ${cr} ${cr} 0 0 1 ${c.x} ${c.y}`,
    `A ${rInner} ${rInner} 0 ${largeInner} 0 ${d.x} ${d.y}`,
    `A ${cr} ${cr} 0 0 1 ${startInnerJoin.x} ${startInnerJoin.y}`,
    `L ${startOuterJoin.x} ${startOuterJoin.y}`,
    'Z',
  ].join(' ')
}

/** Outset (px) of the click/focus selection frame around a sector or ring. */
export const STAGE_RADIAL_SELECT_OUTSET_PX = 3

/**
 * Selection frame that wraps a rounded annular sector.
 * Radii grow outward and the angular span expands so the stroke sits
 * outside the sector / ring instead of using the SVG bounding box.
 */
export function describeArcSectorSelectFrame(
  cx: number,
  cy: number,
  rInner: number,
  rOuter: number,
  startAngle: number,
  endAngle: number,
  cornerRadius = 8,
  outsetPx = STAGE_RADIAL_SELECT_OUTSET_PX,
): string {
  const outset = Math.max(0, outsetPx)
  const mid = Math.max(1, (rInner + rOuter) / 2)
  const angPad = (outset / mid) * (180 / Math.PI)
  return describeRoundedArcSector(
    cx,
    cy,
    Math.max(1, rInner - outset),
    rOuter + outset,
    startAngle - angPad,
    endAngle + angPad,
    cornerRadius + outset,
  )
}

export function hitZoneForRadius(
  r: number,
  radii: {
    center?: number
    primaryInner?: number
    primaryOuter?: number
    secondaryOuter?: number
  } = {},
): PolarHitZone {
  const center = radii.center ?? STAGE_RADIAL_R_CENTER
  const primaryInner = radii.primaryInner ?? STAGE_RADIAL_R_PRIMARY_INNER
  const primaryOuter = radii.primaryOuter ?? STAGE_RADIAL_R_PRIMARY_OUTER
  const secondaryOuter = radii.secondaryOuter ?? STAGE_RADIAL_R_SECONDARY_OUTER
  // Hub→primary GAP band counts as ring1 so the pointer never dies in the channel.
  if (r < Math.min(center, primaryInner)) return 'center'
  if (r < primaryOuter) return 'ring1'
  // Primary→secondary GAP band counts as ring2 (continuous hover into sub-arcs).
  if (r < secondaryOuter) return 'ring2'
  return 'outside'
}

/**
 * Resolve which primary sector the pointer is over.
 * When `lockedSector` is set, apply angular hysteresis so tiny gap crossings
 * do not flicker the active sector.
 */
export function hitPrimarySector(
  thetaDeg: number,
  lockedSector: number | null = null,
  hysteresisDeg = STAGE_RADIAL_ANGULAR_HYSTERESIS_DEG,
): number {
  for (let i = 0; i < STAGE_RADIAL_SECTOR_COUNT; i += 1) {
    if (angleInSector(thetaDeg, i)) return i
  }

  // Pointer sits in a gap — snap to nearest mid, or keep locked within hysteresis.
  if (lockedSector != null) {
    const mid = sectorMidAngle(lockedSector)
    if (Math.abs(shortestAngleDelta(mid, thetaDeg)) <= STAGE_RADIAL_SECTOR_SPAN_DEG / 2 + hysteresisDeg) {
      return lockedSector
    }
  }

  let best = 0
  let bestDist = Infinity
  for (let i = 0; i < STAGE_RADIAL_SECTOR_COUNT; i += 1) {
    const dist = Math.abs(shortestAngleDelta(sectorMidAngle(i), thetaDeg))
    if (dist < bestDist) {
      bestDist = dist
      best = i
    }
  }
  return best
}

/**
 * Angular span of one secondary sub-arc inside a parent primary sector.
 * Combined spans of all N sub-arcs (including inter-arc gaps) equal the parent's
 * exact [start, end]. First sub-arc starts at parent.start; last ends at parent.end.
 */
export function secondarySubArcRange(
  sectorIndex: number,
  actionIndex: number,
  actionCount: number,
  gapHalfDeg = STAGE_RADIAL_SECONDARY_GAP_HALF_DEG,
): { start: number; end: number } | null {
  if (actionCount <= 0 || actionIndex < 0 || actionIndex >= actionCount) return null
  const parent = sectorAngleRange(sectorIndex)
  const parentSpan = normalizeAngle(parent.end - parent.start)
  if (actionCount === 1) {
    return { start: parent.start, end: parent.end }
  }

  const gapFull = gapHalfDeg * 2
  const usable = Math.max(0, parentSpan - gapFull * (actionCount - 1))
  const slice = usable / actionCount
  const offset = actionIndex * (slice + gapFull)
  return {
    start: normalizeAngle(parent.start + offset),
    end: normalizeAngle(parent.start + offset + slice),
  }
}

/**
 * Secondary sub-action under the pointer, constrained to the parent sector's
 * exact angular span (subdivided evenly among N actions).
 */
export function hitSecondaryAction(
  thetaDeg: number,
  sectorIndex: number,
  actionCount: number,
): number | null {
  if (actionCount <= 0) return null
  if (actionCount === 1) {
    return angleInSector(thetaDeg, sectorIndex) ? 0 : null
  }

  const t = normalizeAngle(thetaDeg)
  for (let i = 0; i < actionCount; i += 1) {
    const range = secondarySubArcRange(sectorIndex, i, actionCount)
    if (!range) continue
    const { start, end } = range
    if (start <= end) {
      if (t >= start && t < end) return i
    } else if (t >= start || t < end) {
      return i
    }
  }

  // Pointer in a secondary gap — snap to nearest mid while still inside parent.
  if (!angleInSector(thetaDeg, sectorIndex)) return null
  let best = 0
  let bestDist = Infinity
  for (let i = 0; i < actionCount; i += 1) {
    const dist = Math.abs(shortestAngleDelta(secondaryActionAngle(sectorIndex, i, actionCount), t))
    if (dist < bestDist) {
      bestDist = dist
      best = i
    }
  }
  return best
}

/** Mid-angle of a secondary sub-arc (for icon placement). */
export function secondaryActionAngle(
  sectorIndex: number,
  actionIndex: number,
  actionCount: number,
): number {
  if (actionCount <= 1) return sectorMidAngle(sectorIndex)
  const range = secondarySubArcRange(sectorIndex, actionIndex, actionCount)
  if (!range) return sectorMidAngle(sectorIndex)
  const span = normalizeAngle(range.end - range.start)
  return normalizeAngle(range.start + span / 2)
}

/**
 * Clamp an expanded dial center so the full outer radius stays inside the viewport
 * with at least `margin` padding.
 */
export function clampExpandedDialCenter(
  anchor: Point,
  viewport: ViewportSize,
  outerRadius: number,
  margin = STAGE_RADIAL_EDGE_MARGIN,
): Point {
  const clearance = outerRadius + margin
  const minX = clearance
  const maxX = Math.max(clearance, viewport.width - clearance)
  const minY = clearance
  const maxY = Math.max(clearance, viewport.height - clearance)
  return {
    x: Math.min(maxX, Math.max(minX, anchor.x)),
    y: Math.min(maxY, Math.max(minY, anchor.y)),
  }
}

/** Clamp a docked hub point so the compact pill stays on-screen. */
export function clampHubPoint(
  point: Point,
  viewport: ViewportSize,
  hubHalfWidth = 72,
  hubHalfHeight = 18,
  margin = 8,
): Point {
  return {
    x: Math.min(
      Math.max(point.x, hubHalfWidth + margin),
      Math.max(hubHalfWidth + margin, viewport.width - hubHalfWidth - margin),
    ),
    y: Math.min(
      Math.max(point.y, hubHalfHeight + margin),
      Math.max(hubHalfHeight + margin, viewport.height - hubHalfHeight - margin),
    ),
  }
}

export function pointFromAnchorRatios(
  ratios: AnchorRatios,
  viewport: ViewportSize,
): Point {
  return {
    x: ratios.rx * viewport.width,
    y: ratios.ry * viewport.height,
  }
}

export function anchorRatiosFromPoint(
  point: Point,
  viewport: ViewportSize,
): AnchorRatios {
  const width = Math.max(1, viewport.width)
  const height = Math.max(1, viewport.height)
  return {
    rx: point.x / width,
    ry: point.y / height,
  }
}

/** Default top-center anchor below the titlebar / chrome actions. */
export function defaultStageRadialAnchor(viewport: ViewportSize): Point {
  return clampHubPoint(
    { x: viewport.width * 0.5, y: 56 },
    viewport,
  )
}

export function defaultStageRadialAnchorRatios(viewport: ViewportSize): AnchorRatios {
  return anchorRatiosFromPoint(defaultStageRadialAnchor(viewport), viewport)
}
