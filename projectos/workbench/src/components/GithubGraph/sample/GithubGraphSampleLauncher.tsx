/**
 * DEV-ONLY chrome entry: open GitHub Graph sample from any repo.
 * Delete with `sample/` before shipping.
 */
import { GitPullRequest } from 'lucide-react'
import { useI18n } from '../../../i18n'
import { useChatSessionStore } from '../../../state/chatSessionStore'
import { useGithubGraphSampleStore } from './githubGraphSampleStore'
import styles from './GithubGraphSampleLauncher.module.css'

interface Props {
  compact?: boolean
}

export default function GithubGraphSampleLauncher({ compact = false }: Props) {
  const { ts } = useI18n()
  const setGithubGraphOpen = useChatSessionStore((s) => s.setGithubGraphOpen)
  const enabled = useGithubGraphSampleStore((s) => s.enabled)
  const openSample = useGithubGraphSampleStore((s) => s.openSample)
  const disable = useGithubGraphSampleStore((s) => s.disable)

  return (
    <button
      type="button"
      className={`${styles.trigger} ${compact ? styles.compactTrigger : ''} ${enabled ? styles.triggerOn : ''}`}
      title={ts('chat.githubGraph.sample.launcherTitle')}
      aria-label={ts('chat.githubGraph.sample.launcherTitle')}
      aria-pressed={enabled}
      data-github-graph-sample-launcher=""
      onClick={() => {
        if (enabled) {
          disable()
          return
        }
        openSample('partition')
        setGithubGraphOpen(true)
      }}
    >
      <GitPullRequest size={compact ? 14 : 16} strokeWidth={1.75} aria-hidden />
      <span className={styles.mark} aria-hidden>
        S
      </span>
    </button>
  )
}
