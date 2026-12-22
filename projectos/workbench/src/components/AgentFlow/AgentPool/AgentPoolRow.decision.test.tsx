import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { projectAgentPool } from './projectAgentPool'
import AgentPoolRow from './AgentPoolRow'
import {
  buildAgentFlowSampleSnapshot,
  emptySamplePoolOverlay,
} from '../sample/agentFlowSampleData'

describe('AgentPoolRow decision path', () => {
  it('renders sample pool lanes as decision paths instead of time waterfalls', () => {
    const snapshot = buildAgentFlowSampleSnapshot('agent', Date.parse('2026-11-08T12:00:00.000Z'))
    const tasks = projectAgentPool({
      ...snapshot.poolInput,
      overlay: emptySamplePoolOverlay(snapshot.poolBaseHistory),
    })
    const markup = tasks
      .map((task) =>
        renderToStaticMarkup(
          <AgentPoolRow
            task={task}
            nowMs={Date.parse('2026-11-08T12:00:00.000Z')}
            poolOriginMs={snapshot.poolInput.poolOriginMs ?? 0}
            expanded={task.source === 'root'}
            onToggleExpand={() => undefined}
            onDone={() => undefined}
          />,
        ),
      )
      .join('\n')

    expect(markup).not.toContain('compactTrack')
    expect(markup).not.toContain('miniWaterfall')
    expect(markup).toContain('role="status"')
    expect(markup).toMatch(/Direction|方向|Design|方案|Implementation|实现/)
    expect(markup).toMatch(/No decision yet|尚未形成决策/)
    expect(markup).toContain('Rewrite the heading copy only')
    expect(markup).toContain('Keep session cookie path stable')
    expect(markup).toMatch(/Login heading is unclear/)
    expect(markup).toContain('Follow the confirmed plan')
    expect(markup).toContain('UI Polish')
    expect(markup).toContain('Auth Guard')
    expect(markup).toContain('Map auth ownership edges')
    expect(markup).toContain('>GA<')
    expect(markup).toContain('>UP<')
    expect(markup).toContain('>AG<')
    expect(markup).toContain('>E<')
    expect(markup).not.toContain('Locate plan')
    expect(markup).not.toContain(' › ')
    expect(markup).not.toContain('>S<')
    expect(markup).not.toMatch(/Show \d+ prior rounds|查看此前/)
    expect(markup).toMatch(/Run 001/)
    expect(markup).toContain('aria-expanded="true"')
    expect(markup).toContain('aria-expanded="false"')
    expect(markup).not.toContain('expandBtn')
    expect(markup).toMatch(/Collapse agent details|收起 Agent 详情/)
    const summaryAt = markup.search(/决策概览|Decision summary/)
    const historyAt = markup.search(/Run 001/)
    expect(summaryAt).toBeGreaterThan(-1)
    expect(historyAt).toBeGreaterThan(summaryAt)
  })
})
