import { describe, expect, it } from 'vitest'
import { buildSessionGraph } from '@contracts/index'
import {
  SAMPLE_GRAPH,
  buildSessionGraphSampleSnapshot,
} from './sample/sessionGraphSampleData'
import {
  estimateSessionGraphNodeHeight,
  layoutSessionGraph,
} from './layoutSessionGraph'
import { SESSION_NODE_WIDTH } from './sessionGraphNodeMetrics'
import {
  routeSessionForkEdges,
  sampleSessionForkEdgePath,
  sessionForkPathHitsBounds,
} from './sessionForkEdgeRouting'

function segmentsCross(
  a: { x: number; y: number },
  b: { x: number; y: number },
  c: { x: number; y: number },
  d: { x: number; y: number },
) {
  const orient = (
    p: { x: number; y: number },
    q: { x: number; y: number },
    r: { x: number; y: number },
  ) => (q.x - p.x) * (r.y - p.y) - (q.y - p.y) * (r.x - p.x)
  const o1 = orient(a, b, c)
  const o2 = orient(a, b, d)
  const o3 = orient(c, d, a)
  const o4 = orient(c, d, b)
  return o1 > 0 !== o2 > 0 && o3 > 0 !== o4 > 0
}

function pathsCross(leftPath: string, rightPath: string): boolean {
  const left = sampleSessionForkEdgePath(leftPath)
  const right = sampleSessionForkEdgePath(rightPath)
  if (left.length < 2 || right.length < 2) return false
  const sharesEndpoint =
    Math.hypot(left[0]!.x - right[0]!.x, left[0]!.y - right[0]!.y) < 16 ||
    Math.hypot(
      left[0]!.x - right[right.length - 1]!.x,
      left[0]!.y - right[right.length - 1]!.y,
    ) < 16 ||
    Math.hypot(
      left[left.length - 1]!.x - right[0]!.x,
      left[left.length - 1]!.y - right[0]!.y,
    ) < 16 ||
    Math.hypot(
      left[left.length - 1]!.x - right[right.length - 1]!.x,
      left[left.length - 1]!.y - right[right.length - 1]!.y,
    ) < 16
  const ends = [left[0]!, left[left.length - 1]!, right[0]!, right[right.length - 1]!]
  for (let a = 0; a < left.length - 1; a++) {
    for (let b = 0; b < right.length - 1; b++) {
      if (!segmentsCross(left[a]!, left[a + 1]!, right[b]!, right[b + 1]!)) continue
      const hit = {
        x: (left[a]!.x + left[a + 1]!.x + right[b]!.x + right[b + 1]!.x) / 4,
        y: (left[a]!.y + left[a + 1]!.y + right[b]!.y + right[b + 1]!.y) / 4,
      }
      if (
        sharesEndpoint &&
        ends.some((end) => Math.hypot(end.x - hit.x, end.y - hit.y) < 16)
      ) {
        continue
      }
      return true
    }
  }
  return false
}

describe('routeSessionForkEdges sample forest', () => {
  it('keeps overview sample connectors off cards and free of crossings', async () => {
    const snapshot = buildSessionGraphSampleSnapshot('overview', 'zh', 'proj_sample')
    const heads = snapshot.records.map((record) => record.head)
    const byId = new Map(heads.map((head) => [head.id, head]))
    // The full view stacks whole subtrees vertically. Keep the strict crossing
    // check on a shallow forest, and check every edge of the full sample for card hits.
    const shallowHeads = heads.filter((head) => {
      let depth = 0
      let parent = head.parentSessionId
      while (parent && byId.has(parent)) {
        depth += 1
        parent = byId.get(parent)?.parentSessionId
      }
      return depth <= 2
    })
    const cases = [
      ...Object.values(SAMPLE_GRAPH).map((graphId) => ({ graphId, full: true })),
      ...Object.values(SAMPLE_GRAPH).map((graphId) => ({ graphId, full: false })),
    ]
    for (const { graphId, full } of cases) {
      const model = buildSessionGraph(
        full ? heads : shallowHeads,
        { graphId },
      )
      const heights = Object.fromEntries(
        model.nodes.map((node) => [node.id, estimateSessionGraphNodeHeight(node)]),
      )
      const layout = await layoutSessionGraph(model, [], { heights })
      const obstacles = model.nodes.flatMap((node) => {
        const position = layout.positions[node.id]
        if (!position) return []
        return [
          {
            id: node.id,
            x: position.x,
            y: position.y,
            width: SESSION_NODE_WIDTH,
            height: heights[node.id] ?? 90,
          },
        ]
      })
      const routed = routeSessionForkEdges(
        model.edges.flatMap((edge) => {
          const source = layout.positions[edge.source]
          const target = layout.positions[edge.target]
          if (!source || !target) return []
          const child = model.nodes.find((node) => node.id === edge.target)
          const siblings = model.nodes.filter((node) => node.parentId === edge.source)
          const aside = child?.forkLayout === 'aside'
          return [
            {
              sourceId: edge.source,
              targetId: edge.target,
              source,
              target,
              sourceHeight: heights[edge.source] ?? 90,
              targetHeight: heights[edge.target] ?? 90,
              placement: child
                ? {
                    forkLayout: aside ? ('aside' as const) : ('below' as const),
                    ...(typeof child.forkAnchorOffsetY === 'number'
                      ? { forkAnchorOffsetY: child.forkAnchorOffsetY }
                      : {}),
                  }
                : null,
              continuationCount: aside
                ? siblings.length
                : siblings.filter((node) => node.forkLayout !== 'aside').length,
            },
          ]
        }),
        obstacles,
      )

      for (const edge of routed) {
        expect(sessionForkPathHitsBounds(edge.path, obstacles)).toBe(false)
      }
      expect(routed).toHaveLength(model.edges.length)
      for (let i = 0; i < routed.length; i++) {
        for (let j = i + 1; j < routed.length; j++) {
          if (!full) expect(pathsCross(routed[i]!.path, routed[j]!.path)).toBe(false)
        }
      }

      const setup = routed.find((edge) => edge.targetId.endsWith('setup_stub'))
      if (setup) {
        expect(setup.path).toContain('L ')
        expect(setup.path).not.toContain('C ')
      }
      const layoutEdge = routed.find((edge) => edge.targetId.endsWith('_layout'))
      if (layoutEdge) {
        expect(layoutEdge.path).toContain('C ')
      }
    }
  })

  it('routes the live checkout forest around cards after reset', () => {
    const cards = [
      { id: 'checkout', x: 24, y: 346, width: 252, height: 288 },
      { id: 'layout', x: 332, y: 351, width: 252, height: 134 },
      { id: 'empty_copy', x: 332, y: 533, width: 252, height: 112 },
      { id: 'palette', x: 640, y: 391, width: 252, height: 112 },
      { id: 'pay_copy', x: 640, y: 527, width: 252, height: 112 },
      { id: 'pay_fix', x: 24, y: 682, width: 252, height: 112 },
      { id: 'pay_500', x: 24, y: 842, width: 252, height: 112 },
      { id: 'retry', x: 332, y: 690, width: 252, height: 112 },
      { id: 'tracking', x: 24, y: 1002, width: 252, height: 112 },
    ]
    const byId = Object.fromEntries(cards.map((card) => [card.id, card]))
    const routed = routeSessionForkEdges(
      [
        {
          sourceId: 'checkout',
          targetId: 'layout',
          source: byId.checkout!,
          target: byId.layout!,
          sourceHeight: 288,
          targetHeight: 134,
          placement: { forkLayout: 'aside', forkAnchorOffsetY: 72 },
          continuationCount: 4,
        },
        {
          sourceId: 'layout',
          targetId: 'empty_copy',
          source: byId.layout!,
          target: byId.empty_copy!,
          sourceHeight: 134,
          targetHeight: 112,
          placement: { forkLayout: 'below' },
          continuationCount: 1,
        },
        {
          sourceId: 'layout',
          targetId: 'palette',
          source: byId.layout!,
          target: byId.palette!,
          sourceHeight: 134,
          targetHeight: 112,
          placement: { forkLayout: 'aside', forkAnchorOffsetY: 96 },
          continuationCount: 2,
        },
        {
          sourceId: 'checkout',
          targetId: 'pay_copy',
          source: byId.checkout!,
          target: byId.pay_copy!,
          sourceHeight: 288,
          targetHeight: 112,
          placement: { forkLayout: 'aside', forkAnchorOffsetY: 118 },
          continuationCount: 4,
        },
        {
          sourceId: 'checkout',
          targetId: 'pay_fix',
          source: byId.checkout!,
          target: byId.pay_fix!,
          sourceHeight: 288,
          targetHeight: 112,
          placement: { forkLayout: 'below' },
          continuationCount: 2,
        },
        {
          sourceId: 'pay_fix',
          targetId: 'pay_500',
          source: byId.pay_fix!,
          target: byId.pay_500!,
          sourceHeight: 112,
          targetHeight: 112,
          placement: { forkLayout: 'below' },
          continuationCount: 1,
        },
        {
          sourceId: 'pay_fix',
          targetId: 'retry',
          source: byId.pay_fix!,
          target: byId.retry!,
          sourceHeight: 112,
          targetHeight: 112,
          placement: { forkLayout: 'aside', forkAnchorOffsetY: 64 },
          continuationCount: 2,
        },
        {
          sourceId: 'checkout',
          targetId: 'tracking',
          source: byId.checkout!,
          target: byId.tracking!,
          sourceHeight: 288,
          targetHeight: 112,
          placement: { forkLayout: 'below' },
          continuationCount: 2,
        },
      ],
      cards,
    )
    for (const edge of routed) {
      expect(sessionForkPathHitsBounds(edge.path, cards)).toBe(false)
    }
    for (let i = 0; i < routed.length; i++) {
      for (let j = i + 1; j < routed.length; j++) {
        expect(pathsCross(routed[i]!.path, routed[j]!.path)).toBe(false)
      }
    }
    const empty = routed.find((edge) => edge.targetId === 'empty_copy')
    const pay500 = routed.find((edge) => edge.targetId === 'pay_500')
    expect(empty?.path).toContain('L ')
    expect(empty?.path).not.toContain('C ')
    expect(pay500?.path).toContain('L ')
    expect(pay500?.path).not.toContain('C ')
  })
})
