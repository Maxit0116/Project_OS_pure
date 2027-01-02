/**
 * DEV-ONLY chrome entry: open Diagram Graph sample from any repo.
 * Delete with `sample/` before shipping.
 */
import { DiagramGraphIcon } from '../../ui/customIcons'
import { useI18n } from '../../../i18n'
import { useDiagramGraphSampleStore } from './diagramGraphSampleStore'
import styles from './DiagramGraphSampleLauncher.module.css'

interface Props {
  compact?: boolean
}

export default function DiagramGraphSampleLauncher({ compact = false }: Props) {
  const { ts } = useI18n()
  const enabled = useDiagramGraphSampleStore((s) => s.enabled)
  const openSample = useDiagramGraphSampleStore((s) => s.openSample)
  const disable = useDiagramGraphSampleStore((s) => s.disable)

  return (
    <button
      type="button"
      className={`${styles.trigger} ${compact ? styles.compactTrigger : ''} ${enabled ? styles.triggerOn : ''}`}
      title={ts('chat.diagramGraph.sample.launcherTitle')}
      aria-label={ts('chat.diagramGraph.sample.launcherTitle')}
      aria-pressed={enabled}
      data-diagram-graph-sample-launcher=""
      onClick={() => {
        if (enabled) {
          disable()
          return
        }
        openSample('gallery')
      }}
    >
      <DiagramGraphIcon size={compact ? 14 : 16} strokeWidth={1.75} aria-hidden />
      <span className={styles.mark} aria-hidden>
        S
      </span>
    </button>
  )
}
