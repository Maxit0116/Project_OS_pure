import { useI18n } from '../../i18n'
import { useWorkbenchStore } from '../../state/workbenchStore'
import { useMergedLiveOverlay } from './useMergedLiveOverlay'
import styles from './LiveGraphFocusChip.module.css'

/** Clears active Focus Task / Focus Agent when set. */
export default function LiveGraphFocusChip() {
  const { ts } = useI18n()
  const focusTaskId = useWorkbenchStore((s) => s.liveGraphFocusTaskId)
  const focusRunId = useWorkbenchStore((s) => s.liveGraphFocusRunId)
  const clearTaskFocus = useWorkbenchStore((s) => s.setLiveGraphFocusTask)
  const clearRunFocus = useWorkbenchStore((s) => s.setLiveGraphFocusRun)
  const overlay = useMergedLiveOverlay(false)

  if (!focusTaskId && !focusRunId) return null

  const agentLabel = focusRunId
    ? overlay?.agentMetaByRunId?.[focusRunId]?.label ??
      overlay?.agentLabelByRunId[focusRunId] ??
      focusRunId.slice(0, 8)
    : null

  const text =
    agentLabel && focusTaskId
      ? ts('map.liveGraph.focusBothActive', { agent: agentLabel, task: focusTaskId })
      : agentLabel
        ? ts('map.liveGraph.focusRunActive', { agent: agentLabel })
        : ts('map.liveGraph.focusActive', { task: focusTaskId! })

  return (
    <div className={styles.chip} role="status">
      <span className={styles.label}>{text}</span>
      <button
        type="button"
        className={`${styles.clear} tech-focus`}
        onClick={() => {
          clearTaskFocus(null)
          clearRunFocus(null)
        }}
      >
        {ts('map.liveGraph.clearFocus')}
      </button>
    </div>
  )
}
