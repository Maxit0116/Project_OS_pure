import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'

import type { DiagramRef } from '@contracts/index'
import DiagramRefCard from './DiagramRefCard'

const base: DiagramRef = {
  refId: 'dref_1',
  status: 'ready',
  kind: 'plan',
  title: 'Checkout flow',
  visualType: 'flowchart',
  reason: 'Shows the order of steps',
  prompt: 'Draw checkout',
  diagramId: 'diagram_1',
  createdAt: '2026-10-19T00:00:00.000Z',
}

function render(ref: DiagramRef): string {
  return renderToStaticMarkup(<DiagramRefCard diagramRef={ref} from="chat" />)
}

describe('DiagramRefCard', () => {
  it('offers a jump to a ready diagram', () => {
    const html = render(base)
    expect(html).toContain('Checkout flow')
    expect(html).toContain('Shows the order of steps')
    expect(html).toMatch(/<button[^>]*>[^<]*(Open diagram|打开图表)/u)
  })

  it('offers generation for a suggestion and retry for a failure, never a jump', () => {
    const { diagramId: _id, ...withoutDiagram } = base
    const suggested = render({ ...withoutDiagram, status: 'suggested' })
    expect(suggested).toMatch(/(Generate diagram|生成图表)/u)
    expect(suggested).not.toMatch(/(Open diagram|打开图表)</u)

    const failed = render({ ...withoutDiagram, status: 'failed', error: 'interrupted' })
    expect(failed).toMatch(/(Retry|重试)/u)
    expect(failed).toMatch(/(interrupted|中断)/u)
  })

  it('shows no actions while generating', () => {
    const { diagramId: _id, ...withoutDiagram } = base
    const html = render({ ...withoutDiagram, status: 'generating' })
    expect(html).not.toContain('<button')
    expect(html).toContain('data-diagram-ref-status="generating"')
  })
})
