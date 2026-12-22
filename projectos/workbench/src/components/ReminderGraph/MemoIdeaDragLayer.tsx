import { useMemo } from 'react'
import { createPortal } from 'react-dom'
import { Lightbulb } from 'lucide-react'
import { useI18n } from '../../i18n'
import { useMemoIdeaDragStore } from '../../state/memoIdeaDragStore'
import { useWorkbenchStore } from '../../state/workbenchStore'
import MemoIdeaDropSurface from './MemoIdeaDropSurface'
import styles from './MemoIdeaDragLayer.module.css'

const GHOST_OFFSET = 14
const FALLBACK_TOP = 40
const FALLBACK_BOTTOM = 6
const MIN_PANEL_WIDTH = 320

/** Vertical extent for the placeholder panel: the Reminder Graph overlay's, else the app's usual panel inset. */
function readGhostVerticalBounds(): { top: number; bottom: number } {
  const overlay = document.querySelector('[data-reminder-graph-overlay]')
  const rect = overlay?.getBoundingClientRect()
  if (rect && rect.height > 0) {
    return { top: Math.max(0, rect.top), bottom: Math.max(0, window.innerHeight - rect.bottom) }
  }
  return { top: FALLBACK_TOP, bottom: FALLBACK_BOTTOM }
}

/**
 * Visuals for a memo being dragged toward AI Chat:
 * - while Chat is closed, a placeholder panel slides out from the right edge;
 * - a card that follows the pointer (and flies back / shrinks on release).
 * The drop-zone scrim itself is `MemoIdeaDropSurface`. Purely presentational —
 * the gesture lives in `useMemoIdeaDrag`.
 */
export default function MemoIdeaDragLayer() {
  const { ts } = useI18n()
  const memoId = useMemoIdeaDragStore((s) => s.memoId)
  const text = useMemoIdeaDragStore((s) => s.text)
  const x = useMemoIdeaDragStore((s) => s.x)
  const y = useMemoIdeaDragStore((s) => s.y)
  const phase = useMemoIdeaDragStore((s) => s.phase)
  const rightPanelOpen = useWorkbenchStore((s) => s.rightPanelOpen)
  const rightPanelWidth = useWorkbenchStore((s) => s.rightPanelWidth)

  const dragId = memoId
  const bounds = useMemo(
    () => (dragId && typeof document !== 'undefined' ? readGhostVerticalBounds() : null),
    [dragId],
  )

  if (!memoId || typeof document === 'undefined') return null

  const t = (key: string) => ts(`chat.reminderGraph.memoIdea.${key}`)
  const live = phase === 'armed' ? t('liveArmed') : phase === 'invalid' ? t('liveBusy') : phase === 'dragging' ? t('liveDragging') : ''
  const releasing = phase === 'committing' || phase === 'cancelling'
  const showGhostPanel = !rightPanelOpen && !releasing
  const panelWidth = Math.min(
    Math.max(rightPanelWidth || MIN_PANEL_WIDTH, MIN_PANEL_WIDTH),
    Math.round(window.innerWidth * 0.5),
  )

  return createPortal(
    <div className={styles.layer}>
      <div className={styles.srOnly} role="status" aria-live="polite">
        {live}
      </div>
      {showGhostPanel && bounds ? (
        // Fixed, untransformed wrapper = stable hit-test rect; the inner panel animates.
        <div
          className={styles.ghostWrap}
          data-memo-drop-ghost=""
          aria-hidden
          style={{ top: bounds.top, bottom: bounds.bottom, width: panelWidth }}
        >
          <div className={styles.ghostPanel}>
            <MemoIdeaDropSurface ghost />
          </div>
        </div>
      ) : null}
      <div
        className={`${styles.card} ${phase === 'armed' ? styles.cardArmed : ''} ${phase === 'invalid' ? styles.cardInvalid : ''} ${releasing ? styles.cardReleasing : ''} ${phase === 'committing' ? styles.cardCommitting : ''}`}
        aria-hidden
        style={{ transform: `translate(${x + GHOST_OFFSET}px, ${y + GHOST_OFFSET}px)` }}
      >
        <div className={styles.cardInner}>
          <div className={styles.cardBody}>
            <Lightbulb size={14} strokeWidth={1.75} className={styles.cardIcon} />
            <span className={styles.cardText}>{text}</span>
          </div>
          <div className={styles.cardFoot}>{t('cancelHint')}</div>
        </div>
      </div>
    </div>,
    document.body,
  )
}
