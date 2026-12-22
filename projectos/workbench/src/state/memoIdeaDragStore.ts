import { create } from 'zustand'

/** Hold time before a press on a memo turns into a drag. */
export const MEMO_DRAG_HOLD_MS = 280
/** Movement (px) during the hold that means "scrolling / selecting", not "dragging". */
export const MEMO_DRAG_SLOP_PX = 6
/** How long the commit / cancel animation runs before the drag layer is torn down. */
export const MEMO_DRAG_SETTLE_MS = 200

export interface MemoDropRect {
  left: number
  top: number
  width: number
  height: number
}

/**
 * Where a drop would land.
 * - `panel`: the open AI Chat panel.
 * - `ghost`: the placeholder panel shown while Chat is closed (it opens on drop).
 */
export type MemoDropTarget = { kind: 'panel' | 'ghost'; rect: MemoDropRect } | null

export interface MemoDropZone {
  rect: MemoDropRect
  ghost: boolean
}

/**
 * - `dragging`: carrying, not over the drop zone
 * - `armed`: over the zone, release will load the idea
 * - `invalid`: over the zone but loading is not possible right now
 * - `committing` / `cancelling`: release animation (layer is about to unmount)
 */
export type MemoDragPhase =
  | 'idle'
  | 'dragging'
  | 'armed'
  | 'invalid'
  | 'committing'
  | 'cancelling'

/** Where would a drop at (x, y) land? `zone` is the drop zone's bounds, or null if none is mounted. */
export function resolveMemoDropTarget(
  x: number,
  y: number,
  zone: MemoDropZone | null,
): MemoDropTarget {
  if (!zone) return null
  const { rect } = zone
  const inside =
    x >= rect.left && x <= rect.left + rect.width && y >= rect.top && y <= rect.top + rect.height
  return inside ? { kind: zone.ghost ? 'ghost' : 'panel', rect } : null
}

export function phaseForDrag(target: MemoDropTarget, blocked: boolean): MemoDragPhase {
  if (!target) return 'dragging'
  return blocked ? 'invalid' : 'armed'
}

interface BeginInput {
  memoId: string
  text: string
  x: number
  y: number
  zone: MemoDropZone | null
  blocked: boolean
  /** Bounds of the memo row — the cancel animation flies the card back here. */
  sourceRect: MemoDropRect | null
}

interface MoveInput {
  x: number
  y: number
  zone: MemoDropZone | null
  blocked: boolean
}

interface MemoIdeaDragState {
  /** Memo being dragged; null when idle. */
  memoId: string | null
  /** Memo whose long-press is in progress (before the drag starts). */
  armingMemoId: string | null
  text: string
  x: number
  y: number
  phase: MemoDragPhase
  target: MemoDropTarget
  sourceRect: MemoDropRect | null
  setArming: (memoId: string | null) => void
  begin: (input: BeginInput) => void
  move: (input: MoveInput) => void
  /** Play the release animation, then tear the drag down. */
  settle: (kind: 'commit' | 'cancel') => void
  /** Tear down immediately. */
  end: () => void
}

let settleTimer: ReturnType<typeof setTimeout> | null = null

function clearSettleTimer() {
  if (settleTimer !== null) {
    clearTimeout(settleTimer)
    settleTimer = null
  }
}

function prefersReducedMotion(): boolean {
  try {
    return typeof window !== 'undefined' && !!window.matchMedia?.('(prefers-reduced-motion: reduce)').matches
  } catch {
    return false
  }
}

const IDLE = {
  memoId: null,
  armingMemoId: null,
  text: '',
  phase: 'idle' as MemoDragPhase,
  target: null,
  sourceRect: null,
}

export const useMemoIdeaDragStore = create<MemoIdeaDragState>((set, get) => ({
  ...IDLE,
  x: 0,
  y: 0,
  setArming: (armingMemoId) => set({ armingMemoId }),
  begin: ({ memoId, text, x, y, zone, blocked, sourceRect }) => {
    clearSettleTimer()
    const target = resolveMemoDropTarget(x, y, zone)
    set({
      memoId,
      armingMemoId: null,
      text,
      x,
      y,
      sourceRect,
      target,
      phase: phaseForDrag(target, blocked),
    })
  },
  move: ({ x, y, zone, blocked }) => {
    if (!get().memoId) return
    const target = resolveMemoDropTarget(x, y, zone)
    set({ x, y, target, phase: phaseForDrag(target, blocked) })
  },
  settle: (kind) => {
    const { memoId, target, sourceRect } = get()
    if (!memoId) return
    clearSettleTimer()
    if (prefersReducedMotion()) {
      set({ ...IDLE })
      return
    }
    if (kind === 'commit' && target) {
      // Shrink into the middle of the zone the idea was dropped on.
      set({
        phase: 'committing',
        x: target.rect.left + target.rect.width / 2,
        y: target.rect.top + target.rect.height / 2,
      })
    } else {
      // Fly back to where it came from.
      set({
        phase: 'cancelling',
        ...(sourceRect ? { x: sourceRect.left, y: sourceRect.top } : {}),
      })
    }
    settleTimer = setTimeout(() => {
      settleTimer = null
      set({ ...IDLE })
    }, MEMO_DRAG_SETTLE_MS)
  },
  end: () => {
    clearSettleTimer()
    set({ ...IDLE })
  },
}))

function rectOf(el: Element): MemoDropRect | null {
  const rect = el.getBoundingClientRect()
  if (rect.width <= 0 || rect.height <= 0) return null
  return { left: rect.left, top: rect.top, width: rect.width, height: rect.height }
}

/**
 * The current drop zone: the mounted AI Chat panel, or — while Chat is closed —
 * the placeholder panel the drag layer slides out.
 */
export function readDropZone(): MemoDropZone | null {
  if (typeof document === 'undefined') return null
  const panel = document.querySelector('[data-tour="chat-panel"]')
  const panelRect = panel ? rectOf(panel) : null
  if (panelRect) return { rect: panelRect, ghost: false }
  const ghost = document.querySelector('[data-memo-drop-ghost]')
  const ghostRect = ghost ? rectOf(ghost) : null
  return ghostRect ? { rect: ghostRect, ghost: true } : null
}

export function readElementRect(el: Element | null | undefined): MemoDropRect | null {
  return el ? rectOf(el) : null
}
