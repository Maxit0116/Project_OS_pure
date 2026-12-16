import { describe, expect, it } from 'vitest'
import {
  buildSwimlaneActivitySeries,
  changeBarWidths,
  dayKeyFromIso,
  gravatarUrl,
  md5Hex,
  rowMatchesSwimlaneFilter,
} from './swimlaneHistoryChrome'

describe('buildSwimlaneActivitySeries', () => {
  it('buckets commits by UTC day', () => {
    const series = buildSwimlaneActivitySeries([
      '2026-11-01T10:00:00.000Z',
      '2026-11-01T18:00:00.000Z',
      '2026-11-03T09:00:00.000Z',
    ])
    expect(series[0]?.day).toBe('2026-11-01')
    expect(series[0]?.count).toBe(2)
    expect(series.at(-1)?.day).toBe('2026-11-03')
    expect(series.at(-1)?.count).toBe(1)
    // Fills the gap day
    expect(series.some((b) => b.day === '2026-11-02' && b.count === 0)).toBe(true)
  })

  it('returns empty when no dates', () => {
    expect(buildSwimlaneActivitySeries([undefined, undefined])).toEqual([])
  })
})

describe('rowMatchesSwimlaneFilter', () => {
  const row = {
    subject: 'feat(auth): login API',
    authorName: 'Alice',
    authorEmail: 'alice@acme.dev',
    sha: 'b200000000000000000000000000000000000002',
    refLabels: ['alice/auth'],
  }

  it('matches subject / author / ref', () => {
    expect(rowMatchesSwimlaneFilter(row, 'login')).toBe(true)
    expect(rowMatchesSwimlaneFilter(row, 'alice')).toBe(true)
    expect(rowMatchesSwimlaneFilter(row, 'alice/auth')).toBe(true)
    expect(rowMatchesSwimlaneFilter(row, 'billing')).toBe(false)
  })

  it('empty query matches all', () => {
    expect(rowMatchesSwimlaneFilter(row, '  ')).toBe(true)
  })
})

describe('changeBarWidths', () => {
  it('scales add/del shares', () => {
    const w = changeBarWidths(75, 25, 100)
    expect(w.total).toBe(100)
    expect(w.addPct).toBe(75)
    expect(w.delPct).toBe(25)
  })

  it('handles missing stats', () => {
    expect(changeBarWidths(undefined, undefined).total).toBe(0)
  })
})

describe('md5Hex / gravatar', () => {
  it('matches known digests', () => {
    expect(md5Hex('')).toBe('d41d8cd98f00b204e9800998ecf8427e')
    expect(md5Hex('test@example.com')).toBe('55502f40dc8b7c769880b10874abc9d0')
  })

  it('builds a gravatar URL', () => {
    expect(gravatarUrl('Test@Example.com', 36)).toContain(
      '55502f40dc8b7c769880b10874abc9d0',
    )
  })
})

describe('dayKeyFromIso', () => {
  it('returns YYYY-MM-DD', () => {
    expect(dayKeyFromIso('2026-11-01T10:00:00.000Z')).toBe('2026-11-01')
    expect(dayKeyFromIso(undefined)).toBeNull()
  })
})
