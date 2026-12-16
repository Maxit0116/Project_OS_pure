import { describe, expect, it } from 'vitest'
import {
  SWIMLANE_ROW_H,
  authorInitials,
  buildSwimlaneRailPath,
  swimlaneCanvasHeight,
  swimlaneGraphWidth,
  swimlaneLaneColor,
  swimlaneLaneX,
  swimlaneRailStrokeWidth,
} from './swimlaneRailPath'

describe('buildSwimlaneRailPath', () => {
  it('draws a full-height vertical for same lane', () => {
    const d = buildSwimlaneRailPath(0, 0)
    expect(d).toBe(`M ${swimlaneLaneX(0)} 0 L ${swimlaneLaneX(0)} ${SWIMLANE_ROW_H}`)
  })

  it('uses a full-row S-cubic for cross-lane (no mid-kink stubs)', () => {
    const d = buildSwimlaneRailPath(0, 1)
    expect(d.startsWith(`M ${swimlaneLaneX(0)} 0 C `)).toBe(true)
    expect(d.endsWith(`${swimlaneLaneX(1)} ${SWIMLANE_ROW_H}`)).toBe(true)
    expect(d.includes(' L ')).toBe(false)
  })

  it('places absolute y0 for shared canvas rows', () => {
    const d = buildSwimlaneRailPath(0, 0, { y0: 80, rowH: 40 })
    expect(d).toBe(`M ${swimlaneLaneX(0)} 80 L ${swimlaneLaneX(0)} 120`)
  })

  it('lengthens control arms for larger lane delta', () => {
    const arm = (d: string) => {
      const m = d.match(/C [\d.]+ ([\d.]+),/)
      return m ? Number(m[1]) : NaN
    }
    expect(arm(buildSwimlaneRailPath(0, 3))).toBeGreaterThan(
      arm(buildSwimlaneRailPath(0, 1)),
    )
  })

  it('respects custom row height', () => {
    const d = buildSwimlaneRailPath(1, 1, { rowH: 40 })
    expect(d).toBe(`M ${swimlaneLaneX(1)} 0 L ${swimlaneLaneX(1)} 40`)
  })
})

describe('swimlane helpers', () => {
  it('cycles lane colors stably', () => {
    expect(swimlaneLaneColor(0)).toBe(swimlaneLaneColor(8))
    expect(swimlaneLaneColor(1)).not.toBe(swimlaneLaneColor(0))
  })

  it('sizes graph width / canvas height', () => {
    expect(swimlaneGraphWidth(1)).toBeGreaterThanOrEqual(64)
    expect(swimlaneGraphWidth(4)).toBeGreaterThan(swimlaneGraphWidth(2))
    expect(swimlaneCanvasHeight(3)).toBe(3 * SWIMLANE_ROW_H)
  })

  it('emphasizes stroke width when selected', () => {
    expect(swimlaneRailStrokeWidth(true)).toBeGreaterThan(
      swimlaneRailStrokeWidth(false),
    )
  })

  it('derives author initials', () => {
    expect(authorInitials('Alice Chen')).toBe('AC')
    expect(authorInitials('bob')).toBe('BO')
    expect(authorInitials(undefined)).toBe('?')
  })
})
