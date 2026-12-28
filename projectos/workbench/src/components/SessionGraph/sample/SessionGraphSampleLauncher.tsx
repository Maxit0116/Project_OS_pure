/**
 * DEV-ONLY chrome entry: open Session Graph sample from any repo.
 * Delete with `sample/` before shipping.
 */
import { SessionGraphIcon } from '../../ui/customIcons'
import { useI18n } from '../../../i18n'
import { useSessionGraphSampleStore } from './sessionGraphSampleStore'
import styles from './SessionGraphSampleLauncher.module.css'

interface Props {
  compact?: boolean
}

export default function SessionGraphSampleLauncher({ compact = false }: Props) {
  const { ts } = useI18n()
  const enabled = useSessionGraphSampleStore((s) => s.enabled)
  const openSample = useSessionGraphSampleStore((s) => s.openSample)
  const disable = useSessionGraphSampleStore((s) => s.disable)

  return (
    <button
      type="button"
      className={`${styles.trigger} ${compact ? styles.compactTrigger : ''} ${enabled ? styles.triggerOn : ''}`}
      title={ts('chat.sessionGraph.sample.launcherTitle')}
      aria-label={ts('chat.sessionGraph.sample.launcherTitle')}
      aria-pressed={enabled}
      data-session-graph-sample-launcher=""
      onClick={() => {
        if (enabled) {
          void disable()
          return
        }
        void openSample('graph')
      }}
    >
      <SessionGraphIcon size={compact ? 14 : 16} strokeWidth={1.75} aria-hidden />
      <span className={styles.mark} aria-hidden>
        S
      </span>
    </button>
  )
}
