import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  MEMO_DRAG_SETTLE_MS,
  phaseForDrag,
  resolveMemoDropTarget,
  useMemoIdeaDragStore,
} from './memoIdeaDragStore'

const panel = { left: 900, top: 40, width: 380, height: 700 }
const zone = { rect: panel, ghost: false }
const ghostZone = { rect: panel, ghost: true }
const sourceRect = { left: 12, top: 220, width: 220, height: 40 }

describe('resolveMemoDropTarget', () => {
  it('targets the chat panel when the pointer is inside it', () => {
    expect(resolveMemoDropTarget(1000, 300, zone)).toEqual({ kind: 'panel', rect: panel })
  })

  it('targets the placeholder panel while chat is closed', () => {
    expect(resolveMemoDropTarget(1000, 300, ghostZone)).toEqual({ kind: 'ghost', rect: panel })
  })

  it('does not target anything outside the zone, or when there is no zone', () => {
    expect(resolveMemoDropTarget(400, 300, zone)).toBeNull()
    expect(resolveMemoDropTarget(1000, 10, zone)).toBeNull()
    expect(resolveMemoDropTarget(1000, 300, null)).toBeNull()
  })
})

describe('phaseForDrag', () => {
  it('maps target + blocked to a phase', () => {
    const target = { kind: 'panel' as const, rect: panel }
    expect(phaseForDrag(null, false)).toBe('dragging')
    expect(phaseForDrag(null, true)).toBe('dragging')
    expect(phaseForDrag(target, false)).toBe('armed')
    expect(phaseForDrag(target, true)).toBe('invalid')
  })
})

describe('useMemoIdeaDragStore', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    useMemoIdeaDragStore.getState().end()
  })
  afterEach(() => {
    vi.useRealTimers()
  })

  const begin = (overrides: { memoId?: string } = {}) =>
    useMemoIdeaDragStore.getState().begin({
      memoId: 'm1',
      text: 'idea',
      x: 10,
      y: 10,
      zone,
      blocked: false,
      sourceRect,
      ...overrides,
    })

  it('tracks a drag through dragging → armed → end', () => {
    const store = useMemoIdeaDragStore
    begin()
    expect(store.getState().memoId).toBe('m1')
    expect(store.getState().phase).toBe('dragging')

    store.getState().move({ x: 1000, y: 200, zone, blocked: false })
    expect(store.getState().phase).toBe('armed')
    expect(store.getState().target?.kind).toBe('panel')

    store.getState().end()
    expect(store.getState().memoId).toBeNull()
    expect(store.getState().phase).toBe('idle')
  })

  it('is invalid over the zone while blocked', () => {
    begin()
    useMemoIdeaDragStore.getState().move({ x: 1000, y: 200, zone, blocked: true })
    expect(useMemoIdeaDragStore.getState().phase).toBe('invalid')
  })

  it('arming marks the pressed memo until the drag begins', () => {
    const store = useMemoIdeaDragStore
    store.getState().setArming('m1')
    expect(store.getState().armingMemoId).toBe('m1')
    begin()
    expect(store.getState().armingMemoId).toBeNull()
  })

  it('cancel flies back to the source row, then tears down', () => {
    const store = useMemoIdeaDragStore
    begin()
    store.getState().move({ x: 300, y: 300, zone, blocked: false })
    store.getState().settle('cancel')
    expect(store.getState().phase).toBe('cancelling')
    expect(store.getState().x).toBe(sourceRect.left)
    expect(store.getState().y).toBe(sourceRect.top)
    expect(store.getState().memoId).toBe('m1')
    vi.advanceTimersByTime(MEMO_DRAG_SETTLE_MS + 1)
    expect(store.getState().memoId).toBeNull()
  })

  it('commit shrinks toward the zone, then tears down', () => {
    const store = useMemoIdeaDragStore
    begin()
    store.getState().move({ x: 1000, y: 200, zone, blocked: false })
    store.getState().settle('commit')
    expect(store.getState().phase).toBe('committing')
    expect(store.getState().x).toBe(panel.left + panel.width / 2)
    vi.advanceTimersByTime(MEMO_DRAG_SETTLE_MS + 1)
    expect(store.getState().phase).toBe('idle')
  })

  it('a new drag cancels a pending settle', () => {
    const store = useMemoIdeaDragStore
    begin()
    store.getState().settle('cancel')
    begin({ memoId: 'm2' })
    vi.advanceTimersByTime(MEMO_DRAG_SETTLE_MS + 1)
    expect(store.getState().memoId).toBe('m2')
  })
})
