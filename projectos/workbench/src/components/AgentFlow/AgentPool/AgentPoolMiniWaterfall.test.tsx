import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import AgentPoolMiniWaterfall from './AgentPoolMiniWaterfall'
import type { AgentPoolSpan } from './projectAgentPool'

const spans: AgentPoolSpan[] = [
  {
    id: 'major:a',
    kind: 'major',
    label: 'Plan',
    status: 'complete',
    startMs: 0,
    endMs: 1000,
    level: 1,
  },
  {
    id: 'major:b',
    kind: 'major',
    label: 'Generate',
    status: 'complete',
    startMs: 1000,
    endMs: 4000,
    level: 1,
  },
]

function widthOf(markup: string, label: string): number {
  const rowStart = markup.indexOf(`aria-label="${label},`)
  const bar = markup.indexOf('style="left:', rowStart)
  const match = /width:([\d.]+)%/.exec(markup.slice(bar, bar + 80))
  return Number(match?.[1])
}

describe('AgentPoolMiniWaterfall axis', () => {
  it('does not squash a sealed run by wall-clock time since it ended', () => {
    // History: origin was hours ago, but the lane is not live.
    const markup = renderToStaticMarkup(
      <AgentPoolMiniWaterfall
        spans={spans}
        originMs={0}
        nowMs={9 * 3_600_000}
        live={false}
        showAxisTicks
      />,
    )
    // 4s of evidence -> 5s axis, so Generate (3s) fills 60% of the track.
    expect(widthOf(markup, 'Generate')).toBeCloseTo(60, 0)
  })

  it('uses the shared range so lanes are comparable', () => {
    const short = renderToStaticMarkup(
      <AgentPoolMiniWaterfall
        spans={spans}
        originMs={0}
        nowMs={0}
        live={false}
        rangeMs={10_000}
        showAxisTicks
      />,
    )
    expect(widthOf(short, 'Generate')).toBeCloseTo(30, 0)
  })

  it('renders sticky axis ticks with friendly labels', () => {
    const markup = renderToStaticMarkup(
      <AgentPoolMiniWaterfall
        spans={spans}
        originMs={0}
        nowMs={0}
        live={false}
        rangeMs={10_000}
        showAxisTicks
      />,
    )
    expect(markup).toContain('>0s<')
    expect(markup).toContain('>10s<')
  })

  it('exposes rows as buttons inside list items (no role override)', () => {
    const markup = renderToStaticMarkup(
      <AgentPoolMiniWaterfall
        spans={spans}
        originMs={0}
        nowMs={0}
        live={false}
        rangeMs={5000}
      />,
    )
    expect(markup).toContain('role="listitem"')
    expect(markup).not.toMatch(/<button[^>]*role="listitem"/)
  })

  it('only grows open spans while live', () => {
    const open: AgentPoolSpan[] = [
      {
        id: 'major:c',
        kind: 'major',
        label: 'Run',
        status: 'running',
        startMs: 0,
        level: 1,
      },
    ]
    const live = renderToStaticMarkup(
      <AgentPoolMiniWaterfall spans={open} originMs={0} nowMs={1500} live rangeMs={5000} />,
    )
    const sealed = renderToStaticMarkup(
      <AgentPoolMiniWaterfall
        spans={open}
        originMs={0}
        nowMs={1500}
        live={false}
        rangeMs={5000}
      />,
    )
    expect(live).toContain('data-growing="true"')
    expect(sealed).not.toContain('data-growing="true"')
  })
})
