import { useCallback, type PointerEvent as ReactPointerEvent } from 'react'
import {
  MEMO_DRAG_HOLD_MS,
  MEMO_DRAG_SLOP_PX,
  readDropZone,
  readElementRect,
  useMemoIdeaDragStore,
} from '../../state/memoIdeaDragStore'

/** Controls inside a memo row that keep their own click / focus behaviour. */
const INTERACTIVE = 'button, input, textarea, a, select, label, [role="checkbox"], [data-no-memo-drag]'

const DRAGGING_ATTR = 'data-memo-idea-dragging'

interface Options {
  memoId: string
  text: string
  disabled?: boolean
  /** True while loading an idea is not possible (e.g. DeepTalk is mid-reply). Read live during the drag. */
  isBlocked?: () => boolean
  /** Called when the memo is released over the AI Chat drop zone. */
  onDrop: (memoId: string) => void
}

/**
 * Long-press-then-drag for a memo row. Press and hold (~280ms) without moving,
 * then move: the row follows the pointer and the AI Chat panel becomes a drop
 * zone. Release over it → `onDrop`. Esc / release elsewhere → cancel.
 *
 * Pointer events on `window` (not HTML5 DnD) so the ghost + drop zone are ours.
 */
export function useMemoIdeaDrag({ memoId, text, disabled, isBlocked, onDrop }: Options) {
  const onPointerDown = useCallback(
    (event: ReactPointerEvent<HTMLElement>) => {
      if (disabled || event.button !== 0 || !event.isPrimary) return
      if ((event.target as HTMLElement).closest(INTERACTIVE)) return

      const startX = event.clientX
      const startY = event.clientY
      const sourceRect = readElementRect(event.currentTarget)
      let dragging = false
      let finished = false
      let lastX = startX
      let lastY = startY

      const store = useMemoIdeaDragStore.getState
      const blocked = () => isBlocked?.() ?? false

      const finish = (outcome: 'commit' | 'cancel') => {
        if (finished) return
        finished = true
        window.clearTimeout(holdTimer)
        window.removeEventListener('pointermove', onMove)
        window.removeEventListener('pointerup', onUp)
        window.removeEventListener('pointercancel', onCancel)
        window.removeEventListener('keydown', onKey, true)
        window.removeEventListener('blur', onCancel)
        if (dragging) {
          document.documentElement.removeAttribute(DRAGGING_ATTR)
          store().settle(outcome)
        } else {
          store().setArming(null)
        }
      }

      // Visible "the long-press registered" feedback while we wait for the hold.
      store().setArming(memoId)

      const holdTimer = window.setTimeout(() => {
        if (finished) return
        dragging = true
        document.documentElement.setAttribute(DRAGGING_ATTR, '')
        store().begin({
          memoId,
          text,
          x: lastX,
          y: lastY,
          zone: readDropZone(),
          blocked: blocked(),
          sourceRect,
        })
      }, MEMO_DRAG_HOLD_MS)

      function onMove(move: PointerEvent) {
        lastX = move.clientX
        lastY = move.clientY
        if (!dragging) {
          // Moved before the hold elapsed → the user is scrolling / selecting.
          if (Math.hypot(lastX - startX, lastY - startY) > MEMO_DRAG_SLOP_PX) finish('cancel')
          return
        }
        store().move({ x: lastX, y: lastY, zone: readDropZone(), blocked: blocked() })
      }

      function onUp() {
        const landed = dragging && store().phase === 'armed'
        finish(landed ? 'commit' : 'cancel')
        if (landed) onDrop(memoId)
      }

      function onCancel() {
        finish('cancel')
      }

      function onKey(key: KeyboardEvent) {
        if (key.key !== 'Escape' || !dragging) return
        // Capture phase: swallow Esc so the overlay underneath does not close.
        key.stopPropagation()
        key.preventDefault()
        finish('cancel')
      }

      window.addEventListener('pointermove', onMove)
      window.addEventListener('pointerup', onUp)
      window.addEventListener('pointercancel', onCancel)
      window.addEventListener('keydown', onKey, true)
      window.addEventListener('blur', onCancel)
    },
    [disabled, isBlocked, memoId, onDrop, text],
  )

  return { onPointerDown }
}
