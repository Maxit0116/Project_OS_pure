/** Pure geometry helpers for the floating Stage Radial dial. */

export const STAGE_RADIAL_SECTOR_COUNT = 8
/** Degrees per primary sector before gap. */
export const STAGE_RADIAL_SECTOR_SPAN_DEG = 360 / STAGE_RADIAL_SECTOR_COUNT
/**
 * Half-gap carved from each sector edge so arcs don't visually fuse.
 * Kept small — hit-testing fills gaps via nearest-mid + hysteresis so the
 * pointer never falls into a dead wedge between adjacent sectors.
 */
export const STAGE_RADIAL_GAP_HALF_DEG = 1.25
/** Angular hysteresis (deg) to avoid flicker across sector gaps. */
export const STAGE_RADIAL_ANGULAR_HYSTERESIS_DEG = 3

export const STAGE_RADIAL_R_CENTER = 52
/**
 * Primary ring starts just outside the hub so hub→sector travel has no
 * hollow dead band (was 64 — a 12px visual/hit gutter).
 */
export const STAGE_RADIAL_R_PRIMARY_INNER = 54
export const STAGE_RADIAL_R_PRIMARY_OUTER = 108
export const STAGE_RADIAL_R_DASH_TRACK = 118
export const STAGE_RADIAL_R_SECONDARY_INNER = 118
export const STAGE_RADIAL_R_SECONDARY_OUTER = 158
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
  cornerRadius = 6,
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
  // Treat the hub→ring seam as ring1 so there is no dead radius band.
  if (r < Math.min(center, primaryInner)) return 'center'
  if (r < primaryOuter) return 'ring1'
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

/** Secondary sub-action index along a bloom arc centered on the primary mid-angle. */
export function hitSecondaryAction(
  thetaDeg: number,
  sectorIndex: number,
  actionCount: number,
  arcSpanDeg = 56,
): number | null {
  if (actionCount <= 0) return null
  if (actionCount === 1) return 0
  const mid = sectorMidAngle(sectorIndex)
  const half = arcSpanDeg / 2
  const delta = shortestAngleDelta(mid, thetaDeg)
  if (Math.abs(delta) > half + STAGE_RADIAL_ANGULAR_HYSTERESIS_DEG) return null
  const t = (delta + half) / (arcSpanDeg || 1)
  const index = Math.round(t * (actionCount - 1))
  return Math.max(0, Math.min(actionCount - 1, index))
}

/** Secondary action mid-angle for layout. */
export function secondaryActionAngle(
  sectorIndex: number,
  actionIndex: number,
  actionCount: number,
  arcSpanDeg = 56,
): number {
  if (actionCount <= 1) return sectorMidAngle(sectorIndex)
  const mid = sectorMidAngle(sectorIndex)
  const half = arcSpanDeg / 2
  const t = actionIndex / (actionCount - 1)
  return normalizeAngle(mid - half + t * arcSpanDeg)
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
