import { useEffect, useState } from 'react'
import type { CodeGraphStatus } from '@contracts/index'
import { useI18n } from '../../i18n'
import { useWorkbenchStore } from '../../state/workbenchStore'
import Button from '../ui/Button'
import SettingsGroup from './SettingsGroup'
import SettingsRow from './SettingsRow'
import styles from './SettingsPanel.module.css'

export default function CodeGraphSettingsSection() {
  const { ts } = useI18n()
  const client = useWorkbenchStore((s) => s.client)
  const project = useWorkbenchStore((s) => s.project)
  const settings = useWorkbenchStore((s) => s.settings)
  const updateSettings = useWorkbenchStore((s) => s.updateSettings)
  const [status, setStatus] = useState<CodeGraphStatus | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const enabled = settings?.codeGraph?.enabled !== false

  useEffect(() => {
    if (!project) return
    let cancelled = false
    const load = () => {
      void client.getCodeGraphStatus(project.projectId).then((next) => {
        if (!cancelled) setStatus(next)
      }).catch((caught: unknown) => {
        if (!cancelled) {
          setError(caught instanceof Error ? caught.message : ts('settings.codeGraph.loadFailed'))
        }
      })
    }
    load()
    const timer = window.setInterval(load, 2500)
    return () => {
      cancelled = true
      window.clearInterval(timer)
    }
  }, [client, project, ts])

  if (!project) {
    return <p className={styles.help}>{ts('settings.codeGraph.noProject')}</p>
  }

  return (
    <div className={styles.section}>
      <p className={styles.help}>{ts('settings.codeGraph.intro')}</p>
      <SettingsGroup>
        <SettingsRow
          title={ts('settings.codeGraph.enabled')}
          description={ts('settings.codeGraph.enabledDesc')}
        >
          <Button
            variant={enabled ? 'primary' : 'secondary'}
            onClick={() => void updateSettings({ codeGraph: { enabled: !enabled } })}
          >
            {enabled ? ts('settings.codeGraph.on') : ts('settings.codeGraph.off')}
          </Button>
        </SettingsRow>
        <SettingsRow title={ts('settings.codeGraph.backend')} description={status?.backend ?? '—'}>
          <span className={styles.rowMeta}>{status?.indexState ?? '—'}</span>
        </SettingsRow>
        <SettingsRow
          title={ts('settings.codeGraph.engine')}
          description={status?.engineVersion ?? ts('settings.codeGraph.unavailable')}
        >
          <span className={styles.rowMeta}>
            {ts('settings.codeGraph.counts', {
              files: String(status?.fileCount ?? 0),
              symbols: String(status?.symbolCount ?? 0),
              edges: String(status?.edgeCount ?? 0),
            })}
          </span>
        </SettingsRow>
        <SettingsRow
          title={ts('settings.codeGraph.pending')}
          description={String(status?.pendingPaths.length ?? 0)}
        >
          <Button
            variant="secondary"
            disabled={busy || !enabled}
            onClick={() => {
              if (!window.confirm(ts('settings.codeGraph.rebuildConfirm'))) return
              setBusy(true)
              setError(null)
              void client.rebuildCodeGraph(project.projectId)
                .then(setStatus)
                .catch((caught: unknown) => {
                  setError(caught instanceof Error ? caught.message : ts('settings.codeGraph.rebuildFailed'))
                })
                .finally(() => setBusy(false))
            }}
          >
            {busy ? ts('settings.codeGraph.rebuilding') : ts('settings.codeGraph.rebuild')}
          </Button>
        </SettingsRow>
      </SettingsGroup>
      {status?.failureReason ? (
        <p className={styles.formError}>{status.failureReason}</p>
      ) : null}
      {error ? <p className={styles.formError}>{error}</p> : null}
    </div>
  )
}
