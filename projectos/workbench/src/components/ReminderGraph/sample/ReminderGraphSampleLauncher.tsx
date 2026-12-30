/**
 * DEV-ONLY chrome entry: open Reminder Graph sample from any repo.
 * Delete with `sample/` before shipping.
 */
import { ReminderGraphIcon } from '../../ui/customIcons'
import { useI18n } from '../../../i18n'
import { useReminderGraphSampleStore } from './reminderGraphSampleStore'
import styles from './ReminderGraphSampleLauncher.module.css'

interface Props {
  compact?: boolean
}

export default function ReminderGraphSampleLauncher({ compact = false }: Props) {
  const { ts } = useI18n()
  const enabled = useReminderGraphSampleStore((s) => s.enabled)
  const openSample = useReminderGraphSampleStore((s) => s.openSample)
  const disable = useReminderGraphSampleStore((s) => s.disable)

  return (
    <button
      type="button"
      className={`${styles.trigger} ${compact ? styles.compactTrigger : ''} ${enabled ? styles.triggerOn : ''}`}
      title={ts('chat.reminderGraph.sample.launcherTitle')}
      aria-label={ts('chat.reminderGraph.sample.launcherTitle')}
      aria-pressed={enabled}
      data-reminder-graph-sample-launcher=""
      onClick={() => {
        if (enabled) {
          disable()
          return
        }
        openSample('day')
      }}
    >
      <ReminderGraphIcon size={compact ? 14 : 16} strokeWidth={1.75} aria-hidden />
      <span className={styles.mark} aria-hidden>
        S
      </span>
    </button>
  )
}
