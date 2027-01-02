import { describe, expect, it } from 'vitest'
import {
  DIAGRAM_MAX_ZOOM,
  DIAGRAM_MIN_ZOOM,
  applyEdgeRubberBand,
  clampDiagramZoom,
  clampPagerOffset,
  collectMountedWindowIds,
  computeAnchoredScroll,
  computeWheelZoom,
  continuousTrackTranslatePx,
  isHorizontalGesture,
  isPinchZoomWheel,
  pagerSnapThresholdPx,
  pagerTrackTranslatePx,
  resolveDiagramNeighbors,
  shouldCommitPagerSwipe,
} from './diagramStageSwipe'

describe('diagramStageSwipe', () => {
  it('resolves previous/next from rail order', () => {
    expect(resolveDiagramNeighbors(['a', 'b', 'c'], 'b')).toEqual({
      prevId: 'a',
      nextId: 'c',
      index: 1,
    })
    expect(resolveDiagramNeighbors(['a', 'b', 'c'], 'a')).toEqual({
      prevId: null,
      nextId: 'b',
      index: 0,
    })
    expect(resolveDiagramNeighbors(['a', 'b', 'c'], 'missing')).toEqual({
      prevId: null,
      nextId: null,
      index: -1,
    })
  })

  it('treats dominant deltaX as a horizontal gesture', () => {
    expect(isHorizontalGesture(20, 4)).toBe(true)
    expect(isHorizontalGesture(4, 20)).toBe(false)
    expect(isHorizontalGesture(2, 1)).toBe(false)
  })

  it('clamps offset when a neighbor is missing', () => {
    expect(clampPagerOffset(40, false, true)).toBe(0)
    expect(clampPagerOffset(-40, true, false)).toBe(0)
    expect(clampPagerOffset(-40, true, true)).toBe(-40)
  })

  it('commits swipe by distance or velocity and clamps snap threshold', () => {
    expect(pagerSnapThresholdPx(300)).toBe(84)
    expect(pagerSnapThresholdPx(500)).toBe(110)
    expect(pagerSnapThresholdPx(1400)).toBe(180)
    expect(shouldCommitPagerSwipe(-150, 500, 0)).toBe(-1)
    expect(shouldCommitPagerSwipe(150, 500, 0)).toBe(1)
    expect(shouldCommitPagerSwipe(-100, 500, 0)).toBe(0)
    expect(shouldCommitPagerSwipe(-20, 500, -0.8)).toBe(-1)
    expect(shouldCommitPagerSwipe(10, 500, 0)).toBe(0)
  })

  it('centers the current page in the 3-slot track', () => {
    expect(pagerTrackTranslatePx(800, 0)).toBe(-800)
    expect(pagerTrackTranslatePx(800, 120)).toBe(-680)
  })

  it('clamps offset to one page and applies soft rubber-band past edges', () => {
    expect(applyEdgeRubberBand(200, 800, true, true)).toBe(200)
    expect(applyEdgeRubberBand(1200, 800, true, true)).toBe(800)
    expect(applyEdgeRubberBand(-1200, 800, true, true)).toBe(-800)
    expect(applyEdgeRubberBand(100, 800, false, true)).toBe(20)
    expect(applyEdgeRubberBand(1000, 800, false, true)).toBe(72)
    expect(applyEdgeRubberBand(-100, 800, true, false)).toBe(-20)
  })

  it('computes continuous track translate and mounted window with logical indices', () => {
    expect(continuousTrackTranslatePx(2, 800, 0)).toBe(-1600)
    expect(continuousTrackTranslatePx(2, 800, 120)).toBe(-1480)
    expect(collectMountedWindowIds(['a', 'b', 'c', 'd'], 0, 1)).toEqual([
      { id: 'a', index: 0 },
      { id: 'b', index: 1 },
    ])
    expect(collectMountedWindowIds(['a', 'b', 'c', 'd'], 2, 1)).toEqual([
      { id: 'b', index: 1 },
      { id: 'c', index: 2 },
      { id: 'd', index: 3 },
    ])
    expect(collectMountedWindowIds(['a', 'b'], -1, 1)).toEqual([])
  })

  it('detects pinch-zoom and modifier-wheel events', () => {
    expect(isPinchZoomWheel({ ctrlKey: true, metaKey: false })).toBe(true)
    expect(isPinchZoomWheel({ ctrlKey: false, metaKey: true })).toBe(true)
    expect(isPinchZoomWheel({ ctrlKey: false, metaKey: false })).toBe(false)
  })

  it('clamps zoom and computes smooth wheel zoom without dropping tiny pinch deltas', () => {
    expect(clampDiagramZoom(0.1)).toBe(DIAGRAM_MIN_ZOOM)
    expect(clampDiagramZoom(5)).toBe(DIAGRAM_MAX_ZOOM)
    expect(clampDiagramZoom(Number.NaN)).toBe(1)

    // Negative deltaY zooms in; positive zooms out.
    expect(computeWheelZoom(1, -10)).toBeCloseTo(Math.exp(0.1), 5)
    expect(computeWheelZoom(1, 10)).toBeCloseTo(Math.exp(-0.1), 5)
    expect(computeWheelZoom(1, 0)).toBe(1)

    // Tiny trackpad pinch ticks accumulate instead of rounding back to 1.
    const tiny = computeWheelZoom(1, -0.2)
    expect(tiny).toBeGreaterThan(1)
    expect(tiny).toBeLessThan(1.01)

    // Large stepped mouse-wheel notches are capped per event.
    expect(computeWheelZoom(1, -200)).toBeCloseTo(1.25, 5)
    expect(computeWheelZoom(1, 200)).toBeCloseTo(0.8, 5)

    // Line-mode wheel deltas (deltaMode = 1) normalize to pixel scale.
    expect(computeWheelZoom(1, -3, 1)).toBeCloseTo(1.25, 5)

    // Respects min/max bounds.
    expect(computeWheelZoom(DIAGRAM_MAX_ZOOM, -50)).toBe(DIAGRAM_MAX_ZOOM)
    expect(computeWheelZoom(DIAGRAM_MIN_ZOOM, 50)).toBe(DIAGRAM_MIN_ZOOM)
  })

  it('computes scroll offset anchored to the pointer during zoom', () => {
    // At scroll=0, anchor=200, zooming 1x -> 2x shifts scroll to 200 so point 200 stays under cursor.
    expect(computeAnchoredScroll(0, 200, 1, 2)).toBe(200)
    // Zooming back 2x -> 1x from scroll=200 returns to 0.
    expect(computeAnchoredScroll(200, 200, 2, 1)).toBe(0)
    // Never returns negative scroll.
    expect(computeAnchoredScroll(0, 200, 1, 0.5)).toBe(0)
    // Preserves non-zero scroll baseline.
    expect(computeAnchoredScroll(100, 100, 1, 1.5)).toBe(200)
  })
})
