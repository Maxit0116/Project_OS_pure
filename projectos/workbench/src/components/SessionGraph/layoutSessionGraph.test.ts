import { describe, expect, it } from 'vitest'
import type { ChatSessionHead } from '@contracts/index'
import { buildSessionGraph } from '@contracts/index'
import {
  SESSION_NODE_WIDTH,
  estimateSessionNodeHeight,
  layoutSessionGraph,
} from './layoutSessionGraph'
import {
  SESSION_FORK_ASIDE_GAP,
  SESSION_FORK_BELOW_GAP,
  sessionNodeBoundsOverlap,
} from './sessionForkLayout'

const now = '2026-08-02T00:00:00.000Z'

function head(partial: Partial<ChatSessionHead> & Pick<ChatSessionHead, 'id'>): ChatSessionHead {
  return {
    title: partial.title ?? partial.id,
    createdAt: now,
    lastUpdatedAt: now,
    chatMode: 'ask',
    isArchived: false,
    status: 'idle',
    classification: 'topic',
    ...partial,
  }
}

describe('layoutSessionGraph', () => {
  it('places a parent above its child', async () => {
    const model = buildSessionGraph([
      head({ id: 'root', title: 'Login' }),
      head({ id: 'child', title: 'Callback', parentSessionId: 'root' }),
      head({ id: 'other', title: 'Billing' }),
    ])
    const layout = await layoutSessionGraph(model)
    const root = layout.positions.root
    const child = layout.positions.child
    const other = layout.positions.other
    expect(root).toBeTruthy()
    expect(child).toBeTruthy()
    expect(other).toBeTruthy()
    expect(root!.y).toBeLessThan(child!.y)
  })

  it('keeps below forks on the parent mainline', async () => {
    const model = buildSessionGraph([
      head({ id: 'root', title: 'Checkout', previewStrip: [{ id: 'n1', kind: 'note', title: 'Main', ts: now }] }),
      head({
        id: 'fix',
        title: 'Pay fix',
        parentSessionId: 'root',
        forkLayout: 'below',
      }),
    ])
    const layout = await layoutSessionGraph(model)
    const root = layout.positions.root!
    const child = layout.positions.fix!
    expect(child.x).toBe(root.x)
    expect(child.y).toBe(root.y + layout.heights.root! + SESSION_FORK_BELOW_GAP)
  })

  it('places aside forks in the right rail instead of the next layered row', async () => {
    const model = buildSessionGraph([
      head({
        id: 'root',
        title: 'Checkout',
        previewStrip: [
          { id: 'n1', kind: 'note', title: 'Main', ts: now },
          { id: 'i1', kind: 'intent', title: 'Pay', ts: now, messageId: 'u1' },
        ],
      }),
      head({
        id: 'copy',
        title: 'Pay copy',
        parentSessionId: 'root',
        forkLayout: 'aside',
        forkAnchorOffsetY: 48,
      }),
      head({
        id: 'layout',
        title: 'Spacing',
        parentSessionId: 'root',
        forkLayout: 'aside',
        forkAnchorOffsetY: 72,
      }),
    ])
    const layout = await layoutSessionGraph(model)
    const root = layout.positions.root!
    const copy = layout.positions.copy!
    const spacing = layout.positions.layout!
    expect(copy.x).toBe(root.x + SESSION_NODE_WIDTH + SESSION_FORK_ASIDE_GAP)
    expect(spacing.x).toBe(copy.x)
    expect(copy.y).toBeLessThan(root.y + layout.heights.root!)
    expect(spacing.y).toBeGreaterThanOrEqual(copy.y + layout.heights.copy!)
  })

  it('does not overlap mixed below and aside descendants', async () => {
    const model = buildSessionGraph([
      head({ id: 'root', title: 'Checkout' }),
      head({
        id: 'aside',
        title: 'Aside',
        parentSessionId: 'root',
        forkLayout: 'aside',
        forkAnchorOffsetY: 40,
      }),
      head({
        id: 'below',
        title: 'Below',
        parentSessionId: 'root',
        forkLayout: 'below',
      }),
      head({
        id: 'nested',
        title: 'Nested aside',
        parentSessionId: 'below',
        forkLayout: 'aside',
        forkAnchorOffsetY: 40,
      }),
    ])
    const layout = await layoutSessionGraph(model)
    const ids = ['root', 'aside', 'below', 'nested']
    for (let i = 0; i < ids.length; i++) {
      for (let j = i + 1; j < ids.length; j++) {
        const a = ids[i]!
        const b = ids[j]!
        expect(
          sessionNodeBoundsOverlap(
            {
              id: a,
              x: layout.positions[a]!.x,
              y: layout.positions[a]!.y,
              width: SESSION_NODE_WIDTH,
              height: layout.heights[a] ?? estimateSessionNodeHeight(1),
            },
            {
              id: b,
              x: layout.positions[b]!.x,
              y: layout.positions[b]!.y,
              width: SESSION_NODE_WIDTH,
              height: layout.heights[b] ?? estimateSessionNodeHeight(1),
            },
          ),
        ).toBe(false)
      }
    }
    expect(layout.positions.nested!.x).toBeGreaterThan(layout.positions.below!.x)
    expect(layout.positions.below!.x).toBe(layout.positions.root!.x)
    expect(layout.positions.below!.y).toBe(
      layout.positions.root!.y + layout.heights.root! + SESSION_FORK_BELOW_GAP,
    )
    expect(layout.positions.aside!.x).toBe(
      layout.positions.root!.x + SESSION_NODE_WIDTH + SESSION_FORK_ASIDE_GAP,
    )
    expect(layout.positions.nested!.x).toBeGreaterThanOrEqual(
      layout.positions.below!.x + SESSION_NODE_WIDTH + SESSION_FORK_ASIDE_GAP,
    )
  })

  it('keeps parent aside forks beside the parent when a below child also forks aside', async () => {
    const model = buildSessionGraph([
      head({
        id: 'root',
        title: 'Checkout',
        previewStrip: [
          { id: 'n1', kind: 'note', title: 'Main', ts: now },
          { id: 'i1', kind: 'intent', title: 'Pay', ts: now, messageId: 'u1' },
          { id: 'i2', kind: 'intent', title: 'Done', ts: now, messageId: 'u2' },
        ],
      }),
      head({
        id: 'aside',
        title: 'Aside',
        parentSessionId: 'root',
        forkLayout: 'aside',
        forkAnchorOffsetY: 48,
      }),
      head({
        id: 'below',
        title: 'Below',
        parentSessionId: 'root',
        forkLayout: 'below',
      }),
      head({
        id: 'retry',
        title: 'Retry',
        parentSessionId: 'below',
        forkLayout: 'aside',
        forkAnchorOffsetY: 40,
      }),
    ])
    const layout = await layoutSessionGraph(model)
    expect(layout.positions.aside!.x).toBe(
      layout.positions.root!.x + SESSION_NODE_WIDTH + SESSION_FORK_ASIDE_GAP,
    )
    expect(layout.positions.below!.x).toBe(layout.positions.root!.x)
    expect(layout.positions.below!.y).toBe(
      layout.positions.root!.y + layout.heights.root! + SESSION_FORK_BELOW_GAP,
    )
    expect(layout.positions.retry!.x).toBe(
      layout.positions.below!.x + SESSION_NODE_WIDTH + SESSION_FORK_ASIDE_GAP,
    )
    expect(layout.positions.aside!.y).toBeGreaterThanOrEqual(
      layout.positions.root!.y,
    )
    const ids = ['root', 'aside', 'below', 'retry']
    for (let i = 0; i < ids.length; i++) {
      for (let j = i + 1; j < ids.length; j++) {
        const a = ids[i]!
        const b = ids[j]!
        expect(
          sessionNodeBoundsOverlap(
            {
              id: a,
              x: layout.positions[a]!.x,
              y: layout.positions[a]!.y,
              width: SESSION_NODE_WIDTH,
              height: layout.heights[a] ?? estimateSessionNodeHeight(1),
            },
            {
              id: b,
              x: layout.positions[b]!.x,
              y: layout.positions[b]!.y,
              width: SESSION_NODE_WIDTH,
              height: layout.heights[b] ?? estimateSessionNodeHeight(1),
            },
          ),
        ).toBe(false)
      }
    }
  })

  it('moves a blocked aside to the next rail when that slot stays closer to the source row', async () => {
    const model = buildSessionGraph([
      head({
        id: 'root',
        title: 'Checkout',
        previewStrip: [
          { id: 'n1', kind: 'note', title: 'Main', ts: now },
          { id: 'i1', kind: 'intent', title: 'Layout', ts: now, messageId: 'u1' },
          { id: 'i2', kind: 'intent', title: 'Pay', ts: now, messageId: 'u2' },
          { id: 'i3', kind: 'intent', title: 'Fail', ts: now, messageId: 'u3' },
          { id: 'i4', kind: 'intent', title: 'Done', ts: now, messageId: 'u4' },
        ],
      }),
      head({
        id: 'layout',
        title: 'Spacing',
        parentSessionId: 'root',
        forkLayout: 'aside',
        forkAnchorOffsetY: 48,
        previewStrip: [
          { id: 'l1', kind: 'intent', title: 'Tighten', ts: now, messageId: 'l1' },
          { id: 'l2', kind: 'intent', title: 'Color', ts: now, messageId: 'l2' },
        ],
      }),
      head({
        id: 'empty',
        title: 'Empty copy',
        parentSessionId: 'layout',
        forkLayout: 'below',
      }),
      head({
        id: 'palette',
        title: 'Palette',
        parentSessionId: 'layout',
        forkLayout: 'aside',
        forkAnchorOffsetY: 64,
      }),
      head({
        id: 'copy',
        title: 'Pay copy',
        parentSessionId: 'root',
        forkLayout: 'aside',
        forkAnchorOffsetY: 96,
      }),
      head({
        id: 'fix',
        title: 'Pay fix',
        parentSessionId: 'root',
        forkLayout: 'below',
      }),
      head({
        id: 'retry',
        title: 'Retry',
        parentSessionId: 'fix',
        forkLayout: 'aside',
        forkAnchorOffsetY: 40,
      }),
    ])
    const layout = await layoutSessionGraph(model, [], {
      heights: {
        root: 288,
        layout: 112,
        empty: 112,
        palette: 112,
        copy: 112,
        fix: 112,
        retry: 112,
      },
    })
    const root = layout.positions.root!
    const copy = layout.positions.copy!
    const retry = layout.positions.retry!
    const palette = layout.positions.palette!
    const alignedCopyY = Math.max(
      0,
      root.y + 96 - (layout.heights.copy ?? estimateSessionNodeHeight(1)) / 2,
    )
    expect(retry.x).toBe(layout.positions.fix!.x + SESSION_NODE_WIDTH + SESSION_FORK_ASIDE_GAP)
    expect(copy.x).toBeGreaterThan(retry.x)
    expect(copy.x).toBe(palette.x)
    expect(Math.abs(copy.y - alignedCopyY)).toBeLessThan(
      layout.heights.copy ?? estimateSessionNodeHeight(1),
    )
  })

  it('keeps a later aside on its source row when the parent rail slot is free', async () => {
    const model = buildSessionGraph([
      head({
        id: 'root',
        title: 'Checkout',
        previewStrip: [
          { id: 'n1', kind: 'note', title: 'Main', ts: now },
          { id: 'i1', kind: 'intent', title: 'Early', ts: now, messageId: 'u1' },
          { id: 'i2', kind: 'intent', title: 'Late', ts: now, messageId: 'u2' },
          { id: 'i3', kind: 'intent', title: 'Done', ts: now, messageId: 'u3' },
        ],
      }),
      head({
        id: 'early',
        title: 'Early aside',
        parentSessionId: 'root',
        forkLayout: 'aside',
        forkAnchorOffsetY: 36,
      }),
      head({
        id: 'nested',
        title: 'Nested aside',
        parentSessionId: 'early',
        forkLayout: 'aside',
        forkAnchorOffsetY: 40,
      }),
      head({
        id: 'late',
        title: 'Late aside',
        parentSessionId: 'root',
        forkLayout: 'aside',
        forkAnchorOffsetY: 160,
      }),
    ])
    const layout = await layoutSessionGraph(model, [], {
      heights: {
        root: 220,
        early: 90,
        nested: 90,
        late: 90,
      },
    })
    const root = layout.positions.root!
    const late = layout.positions.late!
    const alignedLateY = Math.max(0, root.y + 160 - 45)
    expect(late.x).toBe(root.x + SESSION_NODE_WIDTH + SESSION_FORK_ASIDE_GAP)
    expect(late.y).toBe(alignedLateY)
    expect(layout.positions.nested!.x).toBeGreaterThan(late.x)
    const ids = ['root', 'early', 'nested', 'late']
    for (let i = 0; i < ids.length; i++) {
      for (let j = i + 1; j < ids.length; j++) {
        const a = ids[i]!
        const b = ids[j]!
        expect(
          sessionNodeBoundsOverlap(
            {
              id: a,
              x: layout.positions[a]!.x,
              y: layout.positions[a]!.y,
              width: SESSION_NODE_WIDTH,
              height: layout.heights[a] ?? estimateSessionNodeHeight(1),
            },
            {
              id: b,
              x: layout.positions[b]!.x,
              y: layout.positions[b]!.y,
              width: SESSION_NODE_WIDTH,
              height: layout.heights[b] ?? estimateSessionNodeHeight(1),
            },
          ),
        ).toBe(false)
      }
    }
  })
})
