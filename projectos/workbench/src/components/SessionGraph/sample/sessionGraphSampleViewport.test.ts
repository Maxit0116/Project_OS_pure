import { describe, expect, it } from 'vitest'
import type { SessionGraphLayout } from '../layoutSessionGraph'
import {
  fitSessionGraphSampleViewport,
  largestSessionGraphComponentIds,
} from './sessionGraphSampleViewport'

const layout: SessionGraphLayout = {
  width: 1600,
  height: 1800,
  positions: {
    invoice: { x: 0, y: 0 },
    checkout: { x: 80, y: 1100 },
    layout: { x: 420, y: 1280 },
    pay: { x: 80, y: 1420 },
  },
  heights: {
    invoice: 112,
    checkout: 280,
    layout: 134,
    pay: 112,
  },
}

describe('sessionGraphSampleViewport', () => {
  it('picks the branched checkout tree over an isolated card', () => {
    expect(
      largestSessionGraphComponentIds(
        ['invoice', 'checkout', 'layout', 'pay'],
        [
          { source: 'checkout', target: 'layout' },
          { source: 'checkout', target: 'pay' },
        ],
      ).sort(),
    ).toEqual(['checkout', 'layout', 'pay'])
  })

  it('fits the whole forest when the canvas is large enough', () => {
    const viewport = fitSessionGraphSampleViewport({
      layout,
      canvasWidth: 1400,
      canvasHeight: 1200,
      nodeIds: Object.keys(layout.positions),
      edges: [
        { source: 'checkout', target: 'layout' },
        { source: 'checkout', target: 'pay' },
      ],
    })
    expect(viewport.scale).toBeGreaterThanOrEqual(0.45)
    expect(viewport.scale).toBeLessThanOrEqual(1)
  })

  it('focuses the largest branch tree when the full forest cannot fit', () => {
    const viewport = fitSessionGraphSampleViewport({
      layout,
      canvasWidth: 280,
      canvasHeight: 200,
      nodeIds: Object.keys(layout.positions),
      edges: [
        { source: 'checkout', target: 'layout' },
        { source: 'checkout', target: 'pay' },
      ],
    })
    expect(viewport.scale).toBe(0.45)
    // Checkout tree sits near y=1100; a top-left camera would keep y near 32.
    expect(viewport.y).toBeLessThan(-200)
  })
})
