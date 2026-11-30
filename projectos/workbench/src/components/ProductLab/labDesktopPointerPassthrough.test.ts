import { describe, expect, it, vi } from 'vitest'
import {
  isLabDesktopHitPoint,
  LAB_DESKTOP_HIT_ATTR,
  shouldCaptureLabDesktopPointer,
} from './labDesktopPointerPassthrough'

describe('labDesktopPointerPassthrough', () => {
  it('captures pointer only over interactive Lab surfaces', () => {
    expect(shouldCaptureLabDesktopPointer(false)).toBe(false)
    expect(shouldCaptureLabDesktopPointer(true)).toBe(true)
  })

  it('hit-tests via data-lab-desktop-hit ancestors', () => {
    const hitChild = {
      closest: (selector: string) =>
        selector === `[${LAB_DESKTOP_HIT_ATTR}="true"]` ? {} : null,
    }
    const miss = {
      closest: () => null,
    }

    const doc = {
      elementFromPoint: vi.fn((x: number, y: number) => {
        if (x === 10 && y === 10) return hitChild
        if (x === 50 && y === 50) return miss
        return null
      }),
    } as unknown as Document

    expect(isLabDesktopHitPoint(10, 10, doc)).toBe(true)
    expect(isLabDesktopHitPoint(50, 50, doc)).toBe(false)
    expect(isLabDesktopHitPoint(0, 0, doc)).toBe(false)
  })
})
