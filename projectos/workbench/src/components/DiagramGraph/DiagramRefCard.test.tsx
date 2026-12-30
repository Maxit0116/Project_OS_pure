import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'

import type { ChatSessionHead, DiagramArtifactMeta, DiagramRef } from '@contracts/index'
import DiagramRefCard, { diagramRefIsViewing } from './DiagramRefCard'
import { DiagramSourceView } from './DiagramSourceBar'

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

describe('linked state between a chat card and Diagram Graph', () => {
  it('marks the card whose diagram is on the stage, and only while Diagram Graph is open', () => {
    expect(diagramRefIsViewing(base, 'diagram_1', true)).toBe(true)
    expect(diagramRefIsViewing(base, 'diagram_1', false)).toBe(false)
    expect(diagramRefIsViewing(base, 'another', true)).toBe(false)
    expect(diagramRefIsViewing({ ...base, status: 'failed' }, 'diagram_1', true)).toBe(false)
    expect(render(base)).not.toContain('data-diagram-ref-viewing')
  })

  const meta: DiagramArtifactMeta = {
    id: 'diagram_1',
    title: 'Checkout flow',
    visualType: 'flowchart',
    prompt: 'Draw checkout',
    createdAt: '2026-10-19T00:00:00.000Z',
    htmlRelPath: '.projectos/diagrams/diagram_1.html',
  }
  const head: ChatSessionHead = {
    id: 'chat_1',
    title: 'Checkout discussion',
    createdAt: '2026-10-19T00:00:00.000Z',
    lastUpdatedAt: '2026-10-19T00:00:00.000Z',
    chatMode: 'ask',
    isArchived: false,
    status: 'idle',
  }
  const view = (props: Partial<Parameters<typeof DiagramSourceView>[0]>) =>
    renderToStaticMarkup(
      <DiagramSourceView meta={meta} head={null} sampleMode={false} onLocate={() => {}} {...props} />,
    )

  it('links a diagram back to the conversation that attached it', () => {
    const html = view({
      meta: {
        ...meta,
        sourceSessionId: 'chat_1',
        origin: { trigger: 'agent', messageId: 'msg_1', reason: 'Order matters' },
      },
      head,
    })
    expect(html).toContain('Checkout discussion')
    expect(html).toContain('Order matters')
    expect(html).toMatch(/<button[^>]*>[^<]*(Show in chat|在对话中查看)/u)
  })

  it('says so, without a jump, when the source conversation is gone', () => {
    const html = view({ meta: { ...meta, sourceSessionId: 'chat_gone', origin: { trigger: 'agent' } } })
    expect(html).toMatch(/(no longer available|已不存在)/u)
    expect(html).not.toContain('<button')
  })

  it('stays out of the way for a hand-drawn diagram, except in the sample', () => {
    const manual = { ...meta, origin: { trigger: 'user' as const } }
    expect(view({ meta: manual })).toBe('')
    expect(view({ meta: manual, sampleMode: true })).toContain('data-diagram-source="manual"')
  })
})
