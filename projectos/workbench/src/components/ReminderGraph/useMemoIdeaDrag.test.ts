import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('react', () => ({ useCallback: <T,>(fn: T) => fn }))

import {
  MEMO_DRAG_HOLD_MS,
  MEMO_DRAG_SETTLE_MS,
  MEMO_DRAG_SLOP_PX,
  useMemoIdeaDragStore,
} from '../../state/memoIdeaDragStore'
import { useMemoIdeaDrag } from './useMemoIdeaDrag'

/** Minimal browser stand-in: the suite runs in Node. */
type Box = { left: number; top: number; width: number; height: number }

function installDom(panel: Box | null, ghost: Box | null = null) {
  const win = new EventTarget() as EventTarget & {
    setTimeout: typeof setTimeout
    clearTimeout: typeof clearTimeout
    innerWidth: number
  }
  win.setTimeout = setTimeout
  win.clearTimeout = clearTimeout
  win.innerWidth = 1280
  const attrs = new Set<string>()
  const doc = {
    documentElement: {
      setAttribute: (name: string) => attrs.add(name),
      removeAttribute: (name: string) => attrs.delete(name),
      hasAttribute: (name: string) => attrs.has(name),
    },
    querySelector: (selector: string) => {
      const box = selector.includes('chat-panel') ? panel : selector.includes('drop-ghost') ? ghost : null
      return box ? { getBoundingClientRect: () => ({ ...box }) } : null
    },
  }
  vi.stubGlobal('window', win)
  vi.stubGlobal('document', doc)
  return { win, attrs }
}

function pointer(type: string, x: number, y: number) {
  return Object.assign(new Event(type), { clientX: x, clientY: y })
}

function press(
  handler: (event: never) => void,
  overrides: Record<string, unknown> = {},
  x = 20,
  y = 20,
) {
  handler({
    button: 0,
    isPrimary: true,
    clientX: x,
    clientY: y,
    target: { closest: () => null },
    ...overrides,
  } as never)
}

const panel = { left: 900, top: 40, width: 380, height: 700 }

describe('useMemoIdeaDrag', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    useMemoIdeaDragStore.getState().end()
  })
  afterEach(() => {
    vi.useRealTimers()
    vi.unstubAllGlobals()
  })

  function setup(opts: { disabled?: boolean; isBlocked?: () => boolean } = {}) {
    const dom = installDom(panel)
    const onDrop = vi.fn()
    const { onPointerDown } = useMemoIdeaDrag({
      memoId: 'memo_1',
      text: 'idea',
      onDrop,
      ...opts,
    })
    return { ...dom, onPointerDown, onDrop }
  }

  it('long-press then release over the chat panel drops the memo', () => {
    const { win, attrs, onPointerDown, onDrop } = setup()
    press(onPointerDown)
    vi.advanceTimersByTime(MEMO_DRAG_HOLD_MS + 1)
    expect(useMemoIdeaDragStore.getState().memoId).toBe('memo_1')
    expect(attrs.has('data-memo-idea-dragging')).toBe(true)

    win.dispatchEvent(pointer('pointermove', 1000, 300))
    expect(useMemoIdeaDragStore.getState().target?.kind).toBe('panel')
    win.dispatchEvent(pointer('pointerup', 1000, 300))

    expect(onDrop).toHaveBeenCalledWith('memo_1')
    expect(useMemoIdeaDragStore.getState().phase).toBe('committing')
    expect(attrs.has('data-memo-idea-dragging')).toBe(false)
    vi.advanceTimersByTime(MEMO_DRAG_SETTLE_MS + 1)
    expect(useMemoIdeaDragStore.getState().memoId).toBeNull()
  })

  it('marks the row as arming during the hold, and clears it on an early release', () => {
    const { win, onPointerDown } = setup()
    press(onPointerDown)
    expect(useMemoIdeaDragStore.getState().armingMemoId).toBe('memo_1')
    win.dispatchEvent(pointer('pointerup', 20, 20))
    expect(useMemoIdeaDragStore.getState().armingMemoId).toBeNull()
  })

  it('releasing over the zone while DeepTalk is busy does not drop', () => {
    const { win, onPointerDown, onDrop } = setup({ isBlocked: () => true })
    press(onPointerDown)
    vi.advanceTimersByTime(MEMO_DRAG_HOLD_MS + 1)
    win.dispatchEvent(pointer('pointermove', 1000, 300))
    expect(useMemoIdeaDragStore.getState().phase).toBe('invalid')
    win.dispatchEvent(pointer('pointerup', 1000, 300))
    expect(onDrop).not.toHaveBeenCalled()
    expect(useMemoIdeaDragStore.getState().phase).toBe('cancelling')
  })

  it('releasing outside the drop zone cancels without dropping', () => {
    const { win, onPointerDown, onDrop } = setup()
    press(onPointerDown)
    vi.advanceTimersByTime(MEMO_DRAG_HOLD_MS + 1)
    win.dispatchEvent(pointer('pointermove', 300, 300))
    win.dispatchEvent(pointer('pointerup', 300, 300))
    expect(onDrop).not.toHaveBeenCalled()
    vi.advanceTimersByTime(MEMO_DRAG_SETTLE_MS + 1)
    expect(useMemoIdeaDragStore.getState().memoId).toBeNull()
  })

  it('moving before the hold elapses is a scroll/select, not a drag', () => {
    const { win, onPointerDown, onDrop } = setup()
    press(onPointerDown)
    win.dispatchEvent(pointer('pointermove', 20 + MEMO_DRAG_SLOP_PX + 4, 20))
    vi.advanceTimersByTime(MEMO_DRAG_HOLD_MS + 50)
    expect(useMemoIdeaDragStore.getState().memoId).toBeNull()
    win.dispatchEvent(pointer('pointerup', 1000, 300))
    expect(onDrop).not.toHaveBeenCalled()
  })

  it('a quick click never starts a drag', () => {
    const { win, onPointerDown } = setup()
    press(onPointerDown)
    win.dispatchEvent(pointer('pointerup', 20, 20))
    vi.advanceTimersByTime(MEMO_DRAG_HOLD_MS * 2)
    expect(useMemoIdeaDragStore.getState().memoId).toBeNull()
  })

  it('Esc cancels an active drag', () => {
    const { win, onPointerDown, onDrop } = setup()
    press(onPointerDown)
    vi.advanceTimersByTime(MEMO_DRAG_HOLD_MS + 1)
    win.dispatchEvent(pointer('pointermove', 1000, 300))
    win.dispatchEvent(Object.assign(new Event('keydown'), { key: 'Escape' }))
    win.dispatchEvent(pointer('pointerup', 1000, 300))
    expect(onDrop).not.toHaveBeenCalled()
    vi.advanceTimersByTime(MEMO_DRAG_SETTLE_MS + 1)
    expect(useMemoIdeaDragStore.getState().memoId).toBeNull()
  })

  it('ignores presses on interactive children, secondary buttons and disabled rows', () => {
    const { onPointerDown } = setup()
    press(onPointerDown, { target: { closest: () => ({}) } })
    press(onPointerDown, { button: 2 })
    vi.advanceTimersByTime(MEMO_DRAG_HOLD_MS + 1)
    expect(useMemoIdeaDragStore.getState().memoId).toBeNull()

    const disabled = setup({ disabled: true })
    press(disabled.onPointerDown)
    vi.advanceTimersByTime(MEMO_DRAG_HOLD_MS + 1)
    expect(useMemoIdeaDragStore.getState().memoId).toBeNull()
  })

  it('drops onto the placeholder panel when the chat panel is closed', () => {
    const dom = installDom(null, panel)
    const onDrop = vi.fn()
    const { onPointerDown } = useMemoIdeaDrag({ memoId: 'memo_1', text: 'idea', onDrop })
    press(onPointerDown)
    vi.advanceTimersByTime(MEMO_DRAG_HOLD_MS + 1)
    dom.win.dispatchEvent(pointer('pointermove', 1000, 300))
    expect(useMemoIdeaDragStore.getState().target?.kind).toBe('ghost')
    dom.win.dispatchEvent(pointer('pointerup', 1000, 300))
    expect(onDrop).toHaveBeenCalledWith('memo_1')
  })
})
