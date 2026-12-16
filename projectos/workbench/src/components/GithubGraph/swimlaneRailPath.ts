/**
 * Metro-map rail geometry for History swimlane.
 * Layout semantics stay in layoutGithubCommitSwimlane; this only draws.
 *
 * Visual intent (Project OS tech, restrained):
 * - Continuous vertical “wires” (prefer one shared SVG over per-row kinks)
 * - Cross-lane moves use a single full-height S-cubic (GitKraken/GitLens feel)
 * - Lane colors stay readable on dark chrome without neon glow
 */

export const SWIMLANE_ROW_H = 40
export const SWIMLANE_LANE_GAP = 18
export const SWIMLANE_PAD_X = 14

/** Muted, high-contrast-on-dark lane palette (tech, not neon). */
export const SWIMLANE_LANE_COLORS = [
  '#d97706', // amber
  '#16a34a', // green
  '#0d9488', // teal
  '#2563eb', // blue
  '#7c3aed', // violet
  '#ca8a04', // gold
  '#db2777', // pink
  '#64748b', // slate
] as const

export function swimlaneLaneColor(lane: number): string {
  const colors = SWIMLANE_LANE_COLORS
  return colors[((lane % colors.length) + colors.length) % colors.length]!
}

export function swimlaneLaneX(
  lane: number,
  padX = SWIMLANE_PAD_X,
  gap = SWIMLANE_LANE_GAP,
): number {
  return padX + lane * gap
}

export type RailPathGeom = {
  rowH?: number
  /** Absolute Y of the top edge (shared canvas). Default 0. */
  y0?: number
  emphasized?: boolean
}

/**
 * SVG path for one rail segment.
 *
 * Same lane: full-height vertical (butt caps meet the next row / segment).
 * Cross lane: one S-cubic spanning the whole row — no mid-kink stubs.
 */
export function buildSwimlaneRailPath(
  fromLane: number,
  toLane: number,
  geom: RailPathGeom = {},
): string {
  const H = geom.rowH ?? SWIMLANE_ROW_H
  const y0 = geom.y0 ?? 0
  const y1 = y0 + H
  const x1 = swimlaneLaneX(fromLane)
  const x2 = swimlaneLaneX(toLane)

  if (x1 === x2) {
    return `M ${x1} ${y0} L ${x2} ${y1}`
  }

  // Control arms ~45% of row — longer Δ gets a slightly taller arm so the
  // bend reads as a wire, not a corner. Pure cubic S (no L stubs).
  const laneDelta = Math.abs(toLane - fromLane)
  const arm = H * Math.min(0.42 + laneDelta * 0.04, 0.55)
  const c1y = y0 + arm
  const c2y = y1 - arm

  return `M ${x1} ${y0} C ${x1} ${round2(c1y)}, ${x2} ${round2(c2y)}, ${x2} ${y1}`
}

export function swimlaneRailStrokeWidth(emphasized = false): number {
  return emphasized ? 2.75 : 2.15
}

export function swimlaneGraphWidth(laneCount: number): number {
  return Math.max(
    SWIMLANE_PAD_X * 2 + Math.max(laneCount, 1) * SWIMLANE_LANE_GAP,
    64,
  )
}

export function swimlaneCanvasHeight(rowCount: number, rowH = SWIMLANE_ROW_H): number {
  return Math.max(0, rowCount) * rowH
}

function round2(n: number): number {
  return Math.round(n * 100) / 100
}

export function authorInitials(name: string | undefined): string {
  if (!name?.trim()) return '?'
  const parts = name.trim().split(/\s+/).filter(Boolean)
  if (parts.length === 1) {
    return parts[0]!.slice(0, 2).toUpperCase()
  }
  return `${parts[0]![0] ?? ''}${parts[parts.length - 1]![0] ?? ''}`.toUpperCase()
}
