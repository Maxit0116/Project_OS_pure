import { describe, expect, it } from 'vitest'
import { buildSessionGraph } from '@contracts/index'
import { buildSessionGraphSampleSnapshot, SAMPLE_GRAPH, SAMPLE_SESSION } from './sample/sessionGraphSampleData'
import {
  buildNestedIndex,
  initialNestedRows,
  nestedAncestors,
  nestedDirection,
  nestedGapKey,
  nestedPageKey,
  nestedPageSize,
  projectNestedGraph,
} from './sessionGraphNested'
import {
  layoutNestedGraph,
  NESTED_BOTTOM,
  NESTED_ROW_HEIGHT,
  NESTED_TOP,
  type NestedContent,
} from './sessionGraphNestedLayout'
import { routeNestedEdge } from './sessionGraphNestedRouting'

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
    expect(view.nodes).toHaveLength(4)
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
    const direction = nestedDirection(template)
    const pageKey = nestedPageKey(SAMPLE_SESSION.checkout, direction)
    const firstPage = first.children.get(SAMPLE_SESSION.checkout)!.filter((node) => node.direction === direction)
    expect(firstPage).toHaveLength(nestedPageSize(direction) + 1)
    expect(firstPage[firstPage.length - 1]?.kind).toBe('more')
    const second = projectNestedGraph(index, SAMPLE_SESSION.checkout, { [pageKey]: 1 })
    const secondPage = second.children.get(SAMPLE_SESSION.checkout)!.filter((node) => node.direction === direction)
    expect(secondPage[0]?.id).not.toBe(firstPage[0]?.id)
    const other = direction === 'below' ? 'aside' : 'below'
    expect(second.children.get(SAMPLE_SESSION.checkout)!.filter((node) => node.direction === other))
      .toEqual(first.children.get(SAMPLE_SESSION.checkout)!.filter((node) => node.direction === other))
  })

  it('places core children side by side below a centered parent in negative coordinates', () => {
    const { model, content } = fixture()
    const root = model.nodes.find((node) => node.id === SAMPLE_SESSION.checkout)!
    const template = model.nodes.find((node) => node.id === SAMPLE_SESSION.tracking)!
    const children = [0, 1, 2].map((i) => ({
      ...template, id: `core-${i}`, parentId: root.id, forkLayout: 'below' as const,
    }))
    const index = buildNestedIndex({ ...model, nodes: [root, ...children] })
    const view = projectNestedGraph(index, root.id)
    const layout = layoutNestedGraph(index, view, { cards: {} }, content)
    const parent = layout.cards[root.id]!
    const cards = children.map((child) => layout.cards[child.id]!)
    expect(parent.x).toBe(0)
    expect(parent.y).toBe(0)
    expect(cards[0]!.x).toBeLessThan(0)
    expect(cards[0]!.x + cards[0]!.width).toBeLessThan(cards[1]!.x)
    expect(cards[1]!.x + cards[1]!.width).toBeLessThan(cards[2]!.x)
    expect(Math.max(...cards.map((card) => card.y)) - Math.min(...cards.map((card) => card.y))).toBeLessThanOrEqual(32)
    expect(cards.every((card) => card.y > parent.y + parent.height)).toBe(true)
    expect((cards[0]!.x + cards[0]!.width / 2 + cards[2]!.x + cards[2]!.width / 2) / 2)
      .toBeCloseTo(parent.x + parent.width / 2)
    for (let i = 1; i < parent.rows.length; i++) {
      expect(parent.rows[i]!.top - parent.rows[i - 1]!.top - parent.rows[i - 1]!.height).toBe(0)
    }
    expect(routeNestedEdge(layout.edges.find((edge) => edge.target === 'core-1')!, layout.cards)?.kind).toBe('straight')
    expect(routeNestedEdge(layout.edges.find((edge) => edge.target === 'core-0')!, layout.cards)?.kind).toBe('curve')

    const single = buildNestedIndex({ ...model, nodes: [root, children[0]!] })
    const singleLayout = layoutNestedGraph(single, projectNestedGraph(single, root.id), { cards: {} }, content)
    expect(routeNestedEdge(singleLayout.edges[0]!, singleLayout.cards)?.kind).toBe('straight')
  })

  it('keeps parent cards compact and routes mixed connections without crossing cards', () => {
    const { index, content } = fixture()
    for (const root of index.roots) {
      const view = projectNestedGraph(index, root)
      const layout = layoutNestedGraph(index, view, { cards: {} }, content)
      for (const node of view.nodes) {
        if (node.kind !== 'session') continue
        const card = layout.cards[node.id]!
        const compact = NESTED_TOP + Math.max(1, card.rows.length) * NESTED_ROW_HEIGHT + NESTED_BOTTOM
        expect(card.height - compact).toBeLessThanOrEqual(Math.min(120, compact * 0.35) + 0.01)
      }
      for (const edge of layout.edges) {
        const route = routeNestedEdge(edge, layout.cards)!
        expect(route.hits, `${edge.source} -> ${edge.target}`).toBe(0)
        const start = route.points[0]!
        const source = layout.cards[edge.source]!
        if (edge.direction === 'below') {
          expect(start).toEqual({ x: source.x + source.width / 2, y: source.y + source.height })
        } else {
          expect(start).toEqual({ x: source.x + source.width, y: source.y + edge.sourceY })
        }
      }
    }
  })
})

describe('rich session graph sample', () => {
  it('shows a connected main tree with full cards and summary nodes', () => {
    const { index } = fixture()
    const view = projectNestedGraph(index, SAMPLE_SESSION.checkout)
    expect(view.nodes.length).toBeGreaterThanOrEqual(14)
    expect(view.nodes.filter((node) => node.kind === 'session').length).toBeGreaterThanOrEqual(5)
    expect(view.nodes.filter((node) => node.kind === 'summary').length).toBeGreaterThanOrEqual(8)
    expect(nestedAncestors(index, SAMPLE_SESSION.regression)).toEqual([
      SAMPLE_SESSION.checkout,
      SAMPLE_SESSION.payment,
      SAMPLE_SESSION.pay500,
      SAMPLE_SESSION.idempotency,
      SAMPLE_SESSION.payFix,
      SAMPLE_SESSION.regression,
    ])
    for (const node of view.nodes.filter((item) => item.level === 2)) {
      expect(index.children.get(node.id)?.length ?? 0).toBeGreaterThan(0)
    }
    expect(index.aggregates.get(SAMPLE_SESSION.checkout)).toMatchObject({
      errors: 1,
      pending: 1,
      running: 2,
    })
  })

  it('demonstrates pagination in both branch directions', () => {
    const { index } = fixture()
    const callbacks = projectNestedGraph(index, SAMPLE_SESSION.pay500)
    expect(callbacks.nodes.some((node) => node.kind === 'more' && node.direction === 'aside')).toBe(true)
    const invoices = projectNestedGraph(index, SAMPLE_SESSION.invoiceDownload)
    expect(invoices.nodes.some((node) => node.kind === 'more' && node.direction === 'below')).toBe(true)
  })

  it('lays out every branch without overlapping cards or crossing them with edges', () => {
    const { index, content } = fixture()
    for (const id of index.byId.keys()) {
      if (!index.children.get(id)?.length) continue
      const view = projectNestedGraph(index, id)
      const layout = layoutNestedGraph(index, view, { cards: {} }, content)
      const cards = Object.entries(layout.cards)
      for (let i = 0; i < cards.length; i++) {
        for (let j = i + 1; j < cards.length; j++) {
          const a = cards[i]![1]
          const b = cards[j]![1]
          const overlap = a.x < b.x + b.width && a.x + a.width > b.x &&
            a.y < b.y + b.height && a.y + a.height > b.y
          expect(overlap, `${id}: ${cards[i]![0]} overlaps ${cards[j]![0]}`).toBe(false)
        }
      }
      for (const edge of layout.edges) {
        expect(routeNestedEdge(edge, layout.cards)?.hits, `${id}: ${edge.source} -> ${edge.target}`).toBe(0)
      }
    }
  })
})
