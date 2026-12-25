/**
 * DEV-ONLY sample chrome for Session Graph.
 * The sample entry lives on the top chrome launcher. Scenario switching
 * appears in the Sessions header only while the sample is on.
 * Delete with `sample/` before shipping.
 */
import { RotateCcw } from 'lucide-react'
import { useI18n } from '../../../i18n'
import TabBar from '../../ui/TabBar'
import {
  SESSION_GRAPH_SAMPLE_MARK,
  SESSION_GRAPH_SAMPLE_SCENARIOS,
  type SessionGraphSampleScenario,
} from './sessionGraphSampleData'
import { useSessionGraphSampleStore } from './sessionGraphSampleStore'
import styles from './SessionGraphSampleToolbar.module.css'

export default function SessionGraphSampleToolbar() {
  const { ts } = useI18n()
  const enabled = useSessionGraphSampleStore((s) => s.enabled)
  const scenario = useSessionGraphSampleStore((s) => s.scenario)
  const setScenario = useSessionGraphSampleStore((s) => s.setScenario)
  const resetScenario = useSessionGraphSampleStore((s) => s.resetScenario)

  if (!enabled) return null

  return (
    <div className={styles.root} data-session-graph-sample={SESSION_GRAPH_SAMPLE_MARK}>
      <span className={styles.badge}>{ts('chat.sessionGraph.sample.badge')}</span>
      <div className={styles.subjects}>
        <TabBar
          size="sm"
          chrome="nested"
          tabs={SESSION_GRAPH_SAMPLE_SCENARIOS.map((id) => ({
            id,
            label: ts(
              `chat.sessionGraph.sample.scenario.${id}` as 'chat.sessionGraph.sample.scenario.overview',
            ),
          }))}
          activeId={scenario}
          onChange={(id) => void setScenario(id as SessionGraphSampleScenario)}
        />
      </div>
      <button
        type="button"
        className={styles.reset}
        title={ts('chat.sessionGraph.sample.reset')}
        aria-label={ts('chat.sessionGraph.sample.reset')}
        onClick={() => void resetScenario()}
      >
        <RotateCcw size={13} aria-hidden />
      </button>
    </div>
  )
}
