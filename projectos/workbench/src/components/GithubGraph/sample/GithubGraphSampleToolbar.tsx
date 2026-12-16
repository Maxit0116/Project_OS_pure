/**
 * DEV-ONLY sample chrome for GitHub Graph.
 * Delete with `sample/` before shipping.
 */
import { FlaskConical } from 'lucide-react'
import { useI18n } from '../../../i18n'
import TabBar from '../../ui/TabBar'
import {
  GITHUB_GRAPH_SAMPLE_MARK,
  type GithubGraphSampleScenario,
} from './githubGraphSampleData'
import { useGithubGraphSampleStore } from './githubGraphSampleStore'
import styles from './GithubGraphSampleToolbar.module.css'

const SCENARIOS: GithubGraphSampleScenario[] = [
  'partition',
  'features',
  'history',
  'dirty',
]

export default function GithubGraphSampleToolbar() {
  const { ts } = useI18n()
  const enabled = useGithubGraphSampleStore((s) => s.enabled)
  const scenario = useGithubGraphSampleStore((s) => s.scenario)
  const enable = useGithubGraphSampleStore((s) => s.enable)
  const disable = useGithubGraphSampleStore((s) => s.disable)
  const setScenario = useGithubGraphSampleStore((s) => s.setScenario)

  return (
    <div className={styles.root} data-github-graph-sample={GITHUB_GRAPH_SAMPLE_MARK}>
      <button
        type="button"
        className={`${styles.toggle} ${enabled ? styles.toggleOn : ''}`}
        aria-pressed={enabled}
        title={ts('chat.githubGraph.sample.toggleTitle')}
        onClick={() => {
          if (enabled) disable()
          else enable(scenario)
        }}
      >
        <FlaskConical size={14} aria-hidden />
        <span>{ts('chat.githubGraph.sample.toggle')}</span>
      </button>

      {enabled ? (
        <>
          <span className={styles.badge}>{ts('chat.githubGraph.sample.badge')}</span>
          <div className={styles.subjects}>
            <TabBar
              size="sm"
              chrome="nested"
              tabs={SCENARIOS.map((id) => ({
                id,
                label: ts(
                  `chat.githubGraph.sample.scenario.${id}` as 'chat.githubGraph.sample.scenario.partition',
                ),
              }))}
              activeId={scenario}
              onChange={(id) => setScenario(id as GithubGraphSampleScenario)}
            />
          </div>
        </>
      ) : (
        <span className={styles.hint}>{ts('chat.githubGraph.sample.hint')}</span>
      )}
    </div>
  )
}
