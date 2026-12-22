import { CircleCheckBig, MessageSquarePlus, Ban } from 'lucide-react'
import { useI18n } from '../../i18n'
import { useMemoIdeaDragStore } from '../../state/memoIdeaDragStore'
import { useWorkbenchStore } from '../../state/workbenchStore'
import styles from './MemoIdeaDropSurface.module.css'

interface Props {
  /** Rendered inside the placeholder panel shown while AI Chat is closed. */
  ghost?: boolean
}

/**
 * The "drop it here" overlay for an idea being dragged: a translucent darker scrim,
 * an inset frame and a centred explainer card. Fills its (positioned) parent —
 * the AI Chat panel, or the placeholder panel while Chat is closed.
 */
export default function MemoIdeaDropSurface({ ghost = false }: Props) {
  const { ts } = useI18n()
  const phase = useMemoIdeaDragStore((s) => s.phase)
  const rightPanelTab = useWorkbenchStore((s) => s.rightPanelTab)
  const chatMode = useWorkbenchStore((s) => s.chatMode)

  const active = phase === 'dragging' || phase === 'armed' || phase === 'invalid'
  if (!active) return null

  const armed = phase === 'armed'
  const invalid = phase === 'invalid'
  const needsSwitch = !ghost && (rightPanelTab !== 'chat' || chatMode === 'debug')

  const title = invalid
    ? ts('chat.reminderGraph.memoIdea.dropBusyTitle')
    : ghost
      ? ts(
          armed
            ? 'chat.reminderGraph.memoIdea.dropOpenArmedTitle'
            : 'chat.reminderGraph.memoIdea.dropOpenTitle',
        )
      : ts(
          armed
            ? 'chat.reminderGraph.memoIdea.dropArmedTitle'
            : 'chat.reminderGraph.memoIdea.dropTitle',
        )
  const sub = invalid
    ? ts('chat.reminderGraph.memoIdea.dropBusySub')
    : needsSwitch
      ? ts('chat.reminderGraph.memoIdea.dropSwitchSub')
      : ts('chat.reminderGraph.memoIdea.dropSub')
  const Icon = invalid ? Ban : armed ? CircleCheckBig : MessageSquarePlus

  return (
    <div className={styles.surface} data-state={phase} aria-hidden>
      <div className={styles.scrim} />
      <div className={styles.frame} />
      <div className={styles.card}>
        {/* `key` replays the one-shot pop whenever the state flips. */}
        <span key={phase} className={styles.icon}>
          <Icon size={18} strokeWidth={1.75} />
        </span>
        <span className={styles.title}>{title}</span>
        <span className={styles.sub}>{sub}</span>
      </div>
    </div>
  )
}
