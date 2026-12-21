import { describe, expect, it } from 'vitest'
import {
  axisTickMarks,
  formatElapsed,
  formatTickLabel,
  historyRunStatus,
  laneElapsedMs,
  laneExtentMs,
  niceAxisRangeMs,
  spanDurationLabel,
} from './poolTiming'

describe('poolTiming axis', () => {
  it('snaps the axis to nice tiers with headroom', () => {
    expect(niceAxisRangeMs(0)).toBe(2000)
    expect(niceAxisRangeMs(1500)).toBe(2000)
    expect(niceAxisRangeMs(1800)).toBe(5000)
    expect(niceAxisRangeMs(4000)).toBe(5000)
    expect(niceAxisRangeMs(4500)).toBe(10_000)
    expect(niceAxisRangeMs(100_000)).toBe(120_000)
    expect(niceAxisRangeMs(8 * 3_600_000)).toBe(10 * 3_600_000)
  })

  it('keeps the axis stable while a run grows inside one tier', () => {
    const a = niceAxisRangeMs(5200)
    const b = niceAxisRangeMs(6800)
    expect(a).toBe(b)
  })

  it('bounds sealed lanes by their own evidence, not wall-clock', () => {
    const spans = [{ startMs: 0, endMs: 3000 }]
    expect(
      laneExtentMs({ originMs: 0, nowMs: 9_000_000, spans, live: false }),
    ).toBe(3000)
    expect(
      laneExtentMs({ originMs: 0, nowMs: 9_000_000, spans, live: true }),
    ).toBe(9_000_000)
  })

  it('does not stretch open spans on non-live lanes', () => {
    expect(
      laneExtentMs({
        originMs: 0,
        nowMs: 50_000,
        spans: [{ startMs: 1000, endMs: undefined }],
        live: false,
      }),
    ).toBe(1000)
  })

  it('produces friendly ticks and grid step', () => {
    const { marks, stepPct } = axisTickMarks(10_000)
    expect(marks.map((mark) => mark.ms)).toEqual([0, 2000, 4000, 6000, 8000, 10_000])
    expect(stepPct).toBeCloseTo(20)
    expect(marks[marks.length - 1]?.pct).toBe(100)
  })

  it('formats tick labels compactly', () => {
    expect(formatTickLabel(0)).toBe('0s')
    expect(formatTickLabel(500)).toBe('500ms')
    expect(formatTickLabel(1500)).toBe('1.5s')
    expect(formatTickLabel(30_000)).toBe('30s')
    expect(formatTickLabel(120_000)).toBe('2m')
    expect(formatTickLabel(90_000)).toBe('1m 30s')
  })
})

describe('poolTiming', () => {
  it('formats elapsed durations', () => {
    expect(formatElapsed(420)).toBe('420ms')
    expect(formatElapsed(4200)).toBe('4.2s')
    expect(formatElapsed(18400)).toBe('18s')
    expect(formatElapsed(125000)).toBe('2m 5s')
  })

  it('labels span durations and running state', () => {
    expect(
      spanDurationLabel({ startMs: 0, endMs: 4200 }, 5000),
    ).toBe('4.2s')
    expect(
      spanDurationLabel({ startMs: 0, endMs: undefined }, 5000, 'live'),
    ).toBe('live')
  })

  it('computes lane elapsed from growing span or origin', () => {
    expect(
      laneElapsedMs({
        originMs: 1000,
        nowMs: 6000,
        spans: [{ startMs: 1000, endMs: undefined }],
        live: true,
      }),
    ).toBe(4000)
    expect(
      laneElapsedMs({
        originMs: 1000,
        nowMs: 6000,
        spans: [{ startMs: 0, endMs: 2000 }],
        live: false,
      }),
    ).toBe(2000)
  })

  it('maps history run status from acceptance and spans', () => {
    expect(historyRunStatus({ acceptance: 'accepted' })).toBe('completed')
    expect(
      historyRunStatus({
        spans: [{ status: 'error', endMs: 1 }],
      }),
    ).toBe('failed')
    expect(
      historyRunStatus({
        spans: [{ status: 'running', endMs: undefined }],
      }),
    ).toBe('running')
    expect(
      historyRunStatus({
        spans: [{ status: 'complete', endMs: 10 }],
      }),
    ).toBe('completed')
    expect(historyRunStatus({})).toBe('pending')
  })
})
