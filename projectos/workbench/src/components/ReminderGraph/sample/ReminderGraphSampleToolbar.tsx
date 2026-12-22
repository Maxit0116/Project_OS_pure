/**
 * DEV-ONLY sample chrome for Reminder Graph.
 * Delete with `sample/` before shipping.
 */
import { FlaskConical } from 'lucide-react'
import { useI18n } from '../../../i18n'
import TabBar from '../../ui/TabBar'
import {
  REMINDER_GRAPH_SAMPLE_MARK,
  REMINDER_GRAPH_SAMPLE_SCENARIOS,
  type ReminderGraphSampleScenario,
} from './reminderGraphSampleData'
import { useReminderGraphSampleStore } from './reminderGraphSampleStore'
import styles from './ReminderGraphSampleToolbar.module.css'

export default function ReminderGraphSampleToolbar() {
  const { ts } = useI18n()
  const enabled = useReminderGraphSampleStore((s) => s.enabled)
  const scenario = useReminderGraphSampleStore((s) => s.scenario)
  const enable = useReminderGraphSampleStore((s) => s.enable)
  const disable = useReminderGraphSampleStore((s) => s.disable)
  const setScenario = useReminderGraphSampleStore((s) => s.setScenario)

  return (
    <div className={styles.root} data-reminder-graph-sample={REMINDER_GRAPH_SAMPLE_MARK}>
      <button
        type="button"
        className={`${styles.toggle} ${enabled ? styles.toggleOn : ''}`}
        aria-pressed={enabled}
        title={ts('chat.reminderGraph.sample.toggleTitle')}
        onClick={() => {
          if (enabled) disable()
          else enable(scenario)
        }}
      >
        <FlaskConical size={14} aria-hidden />
        <span>{ts('chat.reminderGraph.sample.toggle')}</span>
      </button>

      {enabled ? (
        <>
          <span className={styles.badge}>{ts('chat.reminderGraph.sample.badge')}</span>
          <div className={styles.subjects}>
            <TabBar
              size="sm"
              chrome="nested"
              tabs={REMINDER_GRAPH_SAMPLE_SCENARIOS.map((id) => ({
                id,
                label: ts(
                  `chat.reminderGraph.sample.scenario.${id}` as 'chat.reminderGraph.sample.scenario.day',
                ),
              }))}
              activeId={scenario}
              onChange={(id) => setScenario(id as ReminderGraphSampleScenario)}
            />
          </div>
        </>
      ) : (
        <span className={styles.hint}>{ts('chat.reminderGraph.sample.hint')}</span>
      )}
    </div>
  )
}
