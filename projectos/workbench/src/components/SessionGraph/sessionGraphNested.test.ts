import { describe, expect, it } from 'vitest'
import { buildSessionGraph } from '@contracts/index'
import { buildSessionGraphSampleSnapshot, SAMPLE_GRAPH, SAMPLE_SESSION } from './sample/sessionGraphSampleData'
import {
  buildNestedIndex,
  initialNestedRows,
  nestedAncestors,
  nestedGapKey,
  projectNestedGraph,
} from './sessionGraphNested'
import { layoutNestedGraph, type NestedContent } from './sessionGraphNestedLayout'

function fixture() {
  const snapshot = buildSessionGraphSampleSnapshot('graph', 'zh', 'project', Date.now())
  const heads = snapshot.records.map((record) => record.head)
  const model = buildSessionGraph(heads, { graphId: SAMPLE_GRAPH.checkout })
  const index = buildNestedIndex(model)
  const content: Record<string, NestedContent> = {}
  for (const record of snapshot.records) {
    const node = index.byId.get(record.head.id)
    if (!node) continue
    const parent = node.parentId ? index.byId.get(node.parentId) : undefined
    const initial = initialNestedRows(node, parent?.title, record.head.createdAt)
    content[node.id] = {
      items: [
        ...initial.filter((item) => item.id.startsWith('note:parent-cite:')),
        ...record.messages.filter((message) => message.role === 'user').map((message) => ({
          id: `intent:${message.id}`,
          kind: 'intent' as const,
          title: message.content.slice(0, 80),
          ts: message.timestamp,
          messageId: message.id,
        })),
      ],
    }
  }
  return { model, index, content }
}

describe('nested session graph', () => {
  it('shows only compact roots in the overview and prioritizes decisions', () => {
    const { index } = fixture()
    const view = projectNestedGraph(index, null)
    expect(view.nodes).toHaveLength(8)
    expect(view.nodes.every((node) => node.kind === 'root')).toBe(true)
    const checkout = view.byId.get(SAMPLE_SESSION.checkout)!
    expect(checkout.preview?.map((item) => item.kind)).toEqual(['decision'])
  })

  it('renders three levels and recursively enters summary sessions', () => {
    const { index } = fixture()
    const view = projectNestedGraph(index, SAMPLE_SESSION.checkout)
    expect(view.byId.get(SAMPLE_SESSION.checkout)?.level).toBe(1)
    expect(view.byId.get(SAMPLE_SESSION.layout)?.kind).toBe('session')
    expect(view.byId.get(SAMPLE_SESSION.palette)?.kind).toBe('summary')
    expect(view.nodes.every((node) => node.level <= 3)).toBe(true)

    const deeper = projectNestedGraph(index, SAMPLE_SESSION.palette)
    expect(deeper.byId.get(SAMPLE_SESSION.palette)?.level).toBe(1)
    expect(nestedAncestors(index, SAMPLE_SESSION.palette)).toEqual([
      SAMPLE_SESSION.checkout,
      SAMPLE_SESSION.layout,
      SAMPLE_SESSION.palette,
    ])
  })

  it('expands spacing to align branches and avoids overlapping cards', () => {
    const { index, content } = fixture()
    const view = projectNestedGraph(index, SAMPLE_SESSION.checkout)
    const layout = layoutNestedGraph(index, view, { cards: {} }, content)
    const root = layout.cards[SAMPLE_SESSION.checkout]!
    const gaps = root.rows.slice(1).map((row, i) => row.top - root.rows[i]!.top - root.rows[i]!.height)
    expect(Math.max(...gaps)).toBeGreaterThan(0)

    const cards = Object.entries(layout.cards)
    for (let i = 0; i < cards.length; i++) {
      for (let j = i + 1; j < cards.length; j++) {
        const a = cards[i]![1]
        const b = cards[j]![1]
        const overlap =
          a.x < b.x + b.width && a.x + a.width > b.x &&
          a.y < b.y + b.height && a.y + a.height > b.y
        expect(overlap, `${cards[i]![0]} overlaps ${cards[j]![0]}`).toBe(false)
      }
    }
    const edge = layout.edges.find((item) => item.target === SAMPLE_SESSION.palette)!
    const parent = layout.cards[edge.source]!
    const row = parent.rows.find((item) => item.row.item?.messageId === 'layout_u2')!
    expect(edge.sourceY).toBe(row.top + row.height / 2)
  })

  it('applies manual dimensions and individual gaps', () => {
    const { index, content } = fixture()
    const view = projectNestedGraph(index, SAMPLE_SESSION.layout)
    const auto = layoutNestedGraph(index, view, { cards: {} }, content)
    const card = auto.cards[SAMPLE_SESSION.layout]!
    const key = nestedGapKey(card.rows[0]!.row.id, card.rows[1]!.row.id)
    const manual = layoutNestedGraph(index, view, {
      cards: {
        [SAMPLE_SESSION.layout]: {
          width: 480,
          gaps: { [key]: 120 },
        },
      },
    }, content)
    const changed = manual.cards[SAMPLE_SESSION.layout]!
    expect(changed.width).toBe(480)
    expect(changed.rows[1]!.top - changed.rows[0]!.top - changed.rows[0]!.height).toBe(120)
    expect(manual.cards[SAMPLE_SESSION.palette]!.x).toBeGreaterThan(
      auto.cards[SAMPLE_SESSION.palette]!.x,
    )
  })

  it('limits wide branches and allows paging through them', () => {
    const { model } = fixture()
    const template = model.nodes.find((node) => node.id === SAMPLE_SESSION.layout)!
    const extra = Array.from({ length: 12 }, (_, i) => ({
      ...template,
      id: `extra-${i}`,
      parentId: SAMPLE_SESSION.checkout,
    }))
    const index = buildNestedIndex({ ...model, nodes: [...model.nodes, ...extra] })
    const first = projectNestedGraph(index, SAMPLE_SESSION.checkout)
    expect(first.children.get(SAMPLE_SESSION.checkout)).toHaveLength(6)
    const second = projectNestedGraph(index, SAMPLE_SESSION.checkout, { [SAMPLE_SESSION.checkout]: 1 })
    expect(second.children.get(SAMPLE_SESSION.checkout)?.[0]?.id).not.toBe(
      first.children.get(SAMPLE_SESSION.checkout)?.[0]?.id,
    )
  })
})
