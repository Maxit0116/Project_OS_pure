import { describe, expect, it } from 'vitest'
import {
  applyEdgeRubberBand,
  clampPagerOffset,
  collectMountedWindowIds,
  continuousTrackTranslatePx,
  isHorizontalGesture,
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
})
