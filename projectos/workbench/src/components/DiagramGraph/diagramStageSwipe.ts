/** Pure helpers for Diagram Graph stage left/right paging and trackpad zoom. */

export const DIAGRAM_MIN_ZOOM = 0.5
export const DIAGRAM_MAX_ZOOM = 2
const WHEEL_ZOOM_SENSITIVITY = 0.01
const WHEEL_ZOOM_MAX_FACTOR = 1.25

export interface DiagramNeighbors {
  prevId: string | null
  nextId: string | null
  index: number
}

export function resolveDiagramNeighbors(
  orderedIds: string[],
  currentId: string | null,
): DiagramNeighbors {
  if (!currentId) return { prevId: null, nextId: null, index: -1 }
  const index = orderedIds.indexOf(currentId)
  if (index < 0) return { prevId: null, nextId: null, index: -1 }
  return {
    prevId: index > 0 ? orderedIds[index - 1]! : null,
    nextId: index < orderedIds.length - 1 ? orderedIds[index + 1]! : null,
    index,
  }
}

/** Dominant-axis check shared by pointer + wheel gestures. */
export function isHorizontalGesture(deltaX: number, deltaY: number, minPx = 6): boolean {
  return Math.abs(deltaX) >= minPx && Math.abs(deltaX) > Math.abs(deltaY)
}

/**
 * Clamp live drag offset so the track cannot overscroll past a missing neighbor.
 * Positive offset reveals previous; negative reveals next.
 */
export function clampPagerOffset(
  offsetPx: number,
  hasPrev: boolean,
  hasNext: boolean,
): number {
  if (offsetPx > 0 && !hasPrev) return 0
  if (offsetPx < 0 && !hasNext) return 0
  return offsetPx
}

/** Distance threshold (px) required on release to magnetically snap to the adjacent diagram. */
export function pagerSnapThresholdPx(widthPx: number): number {
  if (widthPx <= 0) return 0
  return Math.min(180, Math.max(84, widthPx * 0.22))
}

/**
 * Decide whether to commit a swipe on release.
 * @returns `1` previous, `-1` next, `0` snap back
 */
export function shouldCommitPagerSwipe(
  offsetPx: number,
  widthPx: number,
  velocityPxPerMs: number,
): -1 | 0 | 1 {
  if (widthPx <= 0) return 0
  const distanceThreshold = pagerSnapThresholdPx(widthPx)
  const velocityThreshold = 0.55
  if (offsetPx <= -distanceThreshold || velocityPxPerMs <= -velocityThreshold) return -1
  if (offsetPx >= distanceThreshold || velocityPxPerMs >= velocityThreshold) return 1
  return 0
}

/** Target translate for the 3-slot track (prev | current | next). */
export function pagerTrackTranslatePx(viewportWidth: number, dragOffsetPx: number): number {
  return -viewportWidth + dragOffsetPx
}

/**
 * Clamp live drag offset to a single page width, with soft rubber-band damping
 * when dragging past the first or last diagram.
 */
export function applyEdgeRubberBand(
  rawOffsetPx: number,
  viewportWidth: number,
  hasPrev: boolean,
  hasNext: boolean,
): number {
  if (viewportWidth <= 0) return 0
  const maxRubber = Math.min(72, Math.max(24, viewportWidth * 0.12))
  if (rawOffsetPx > 0) {
    if (!hasPrev) return Math.min(maxRubber, rawOffsetPx * 0.2)
    return Math.min(viewportWidth, rawOffsetPx)
  }
  if (rawOffsetPx < 0) {
    if (!hasNext) return -Math.min(maxRubber, Math.abs(rawOffsetPx) * 0.2)
    return -Math.min(viewportWidth, Math.abs(rawOffsetPx))
  }
  return 0
}

/** Target translate for a continuous logical-index track. */
export function continuousTrackTranslatePx(
  activeIndex: number,
  viewportWidth: number,
  dragOffsetPx: number,
): number {
  return -Math.max(0, activeIndex) * viewportWidth + dragOffsetPx
}

/**
 * Return the contiguous window of diagram IDs around `activeIndex` along with
 * their true logical index so each mounted iframe stays pinned at a stable key.
 */
export function collectMountedWindowIds(
  orderedIds: string[],
  activeIndex: number,
  radius = 1,
): Array<{ id: string; index: number }> {
  if (orderedIds.length === 0 || activeIndex < 0) return []
  const start = Math.max(0, activeIndex - radius)
  const end = Math.min(orderedIds.length - 1, activeIndex + radius)
  const out: Array<{ id: string; index: number }> = []
  for (let index = start; index <= end; index += 1) {
    const id = orderedIds[index]
    if (id) out.push({ id, index })
  }
  return out
}

/** Clamp a continuous diagram zoom value without rounding away small pinch ticks. */
export function clampDiagramZoom(
  value: number,
  min = DIAGRAM_MIN_ZOOM,
  max = DIAGRAM_MAX_ZOOM,
): number {
  if (!Number.isFinite(value)) return 1
  return Math.min(max, Math.max(min, value))
}

/** True when a wheel event represents trackpad pinch-to-zoom or Ctrl/Cmd+wheel zoom. */
export function isPinchZoomWheel(event: { ctrlKey: boolean; metaKey: boolean }): boolean {
  return event.ctrlKey || event.metaKey
}

/**
 * Compute the next diagram zoom factor for a single pinch / Ctrl+wheel tick.
 * Negative `deltaY` zooms in; positive `deltaY` zooms out. Per-event factor is
 * capped so stepped mouse-wheel notches feel controlled while fine trackpad
 * pinch deltas remain 1:1.
 */
export function computeWheelZoom(
  currentZoom: number,
  deltaY: number,
  deltaMode = 0,
  min = DIAGRAM_MIN_ZOOM,
  max = DIAGRAM_MAX_ZOOM,
): number {
  const base = clampDiagramZoom(currentZoom, min, max)
  if (!Number.isFinite(deltaY) || deltaY === 0) return base
  const normalizedDeltaY =
    deltaMode === 1 ? deltaY * 16 : deltaMode === 2 ? deltaY * 120 : deltaY
  const factor = Math.min(
    WHEEL_ZOOM_MAX_FACTOR,
    Math.max(1 / WHEEL_ZOOM_MAX_FACTOR, Math.exp(-normalizedDeltaY * WHEEL_ZOOM_SENSITIVITY)),
  )
  return clampDiagramZoom(base * factor, min, max)
}

/** Compute the new scroll offset that keeps `anchor` pinned to the same content point. */
export function computeAnchoredScroll(
  scroll: number,
  anchor: number,
  prevZoom: number,
  nextZoom: number,
): number {
  if (prevZoom <= 0 || nextZoom <= 0) return Math.max(0, scroll)
  return Math.max(0, (scroll + anchor) * (nextZoom / prevZoom) - anchor)
}
