/**
 * DEV-ONLY sample chrome for Diagram Graph.
 * Delete with `sample/` before shipping.
 */
import { FlaskConical } from 'lucide-react'
import { useI18n } from '../../../i18n'
import TabBar from '../../ui/TabBar'
import {
  DIAGRAM_GRAPH_SAMPLE_MARK,
  DIAGRAM_GRAPH_SAMPLE_SCENARIOS,
  type DiagramGraphSampleScenario,
} from './diagramGraphSampleData'
import { useDiagramGraphSampleStore } from './diagramGraphSampleStore'
import styles from './DiagramGraphSampleToolbar.module.css'

export default function DiagramGraphSampleToolbar() {
  const { ts } = useI18n()
  const enabled = useDiagramGraphSampleStore((s) => s.enabled)
  const scenario = useDiagramGraphSampleStore((s) => s.scenario)
  const enable = useDiagramGraphSampleStore((s) => s.enable)
  const disable = useDiagramGraphSampleStore((s) => s.disable)
  const setScenario = useDiagramGraphSampleStore((s) => s.setScenario)

  return (
    <div className={styles.root} data-diagram-graph-sample={DIAGRAM_GRAPH_SAMPLE_MARK}>
      <button
        type="button"
        className={`${styles.toggle} ${enabled ? styles.toggleOn : ''}`}
        aria-pressed={enabled}
        title={ts('chat.diagramGraph.sample.toggleTitle')}
        onClick={() => {
          if (enabled) disable()
          else enable(scenario)
        }}
      >
        <FlaskConical size={14} aria-hidden />
        <span>{ts('chat.diagramGraph.sample.toggle')}</span>
      </button>

      {enabled ? (
        <>
          <span className={styles.badge}>{ts('chat.diagramGraph.sample.badge')}</span>
          <div className={styles.subjects}>
            <TabBar
              size="sm"
              chrome="nested"
              tabs={DIAGRAM_GRAPH_SAMPLE_SCENARIOS.map((id) => ({
                id,
                label: ts(
                  `chat.diagramGraph.sample.scenario.${id}` as 'chat.diagramGraph.sample.scenario.gallery',
                ),
              }))}
              activeId={scenario}
              onChange={(id) => setScenario(id as DiagramGraphSampleScenario)}
            />
          </div>
        </>
      ) : (
        <span className={styles.hint}>{ts('chat.diagramGraph.sample.hint')}</span>
      )}
    </div>
  )
}
