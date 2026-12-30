import { describe, expect, it } from 'vitest'
import {
  routeSessionForkEdges,
  sessionForkPathHitsBounds,
} from './sessionForkEdgeRouting'

describe('messy persisted checkout layout', () => {
  it('keeps displaced checkout connectors off cards', () => {
    const cards = [
      { id: 'checkout', x: 24, y: 346, width: 252, height: 288 },
      { id: 'layout', x: 332, y: 351, width: 252, height: 134 },
      { id: 'empty_copy', x: 332, y: 533, width: 252, height: 112 },
      { id: 'palette', x: 640, y: 391, width: 252, height: 112 },
      { id: 'pay_copy', x: 640, y: 527, width: 252, height: 112 },
      { id: 'pay_fix', x: 54, y: 1482, width: 252, height: 112 },
      { id: 'pay_500', x: 12, y: 1754, width: 252, height: 112 },
      { id: 'retry', x: 304, y: 1618, width: 252, height: 112 },
      { id: 'tracking', x: 346, y: 1396, width: 252, height: 112 },
      { id: 'auth', x: 24, y: 1186, width: 252, height: 112 },
      { id: 'token', x: 332, y: 1200, width: 252, height: 112 },
      { id: 'login_fix', x: 24, y: 1346, width: 252, height: 112 },
      { id: 'login_redirect', x: 24, y: 1618, width: 252, height: 112 },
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
  })
})
