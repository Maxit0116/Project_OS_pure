import { describe, expect, it } from 'vitest'
import { shouldActivateBlankCanvasOnPointerUp } from './sessionGraphCanvasPointer'

describe('shouldActivateBlankCanvasOnPointerUp', () => {
  it('activates only for a true blank-canvas click (armed, not panned)', () => {
    expect(
      shouldActivateBlankCanvasOnPointerUp({
        nodeDragging: false,
        canvasPointerStarted: true,
        wasPan: false,
      }),
    ).toBe(true)
  })

  it('ignores strip/node bubble pointerup that never armed the canvas drag', () => {
    expect(
      shouldActivateBlankCanvasOnPointerUp({
        nodeDragging: false,
        canvasPointerStarted: false,
        wasPan: false,
      }),
    ).toBe(false)
  })

  it('ignores canvas pans and in-progress node drags', () => {
    expect(
      shouldActivateBlankCanvasOnPointerUp({
        nodeDragging: false,
        canvasPointerStarted: true,
        wasPan: true,
      }),
    ).toBe(false)
    expect(
      shouldActivateBlankCanvasOnPointerUp({
        nodeDragging: true,
        canvasPointerStarted: true,
        wasPan: false,
      }),
    ).toBe(false)
  })
})
