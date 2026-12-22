import { useCallback, useEffect, useState } from 'react'
import { KeyRound, Trash2 } from 'lucide-react'
import { useI18n } from '../../i18n'
import { useWorkbenchStore } from '../../state/workbenchStore'
import Button from '../ui/Button'
import TextInput from '../ui/TextInput'
import SettingsGroup from './SettingsGroup'
import styles from './SettingsPanel.module.css'
import credStyles from './ConnectorCredentialsSection.module.css'

interface ConnectorCredentialRow {
  credentialRefId: string
  vendorId: string
  displayName: string
  configured: boolean
  updatedAt?: string
}

export default function ConnectorCredentialsSection() {
  const project = useWorkbenchStore((s) => s.project)
  const client = useWorkbenchStore((s) => s.client)
  const pushToast = useWorkbenchStore((s) => s.pushToast)
  const { ts } = useI18n()

  const [rows, setRows] = useState<ConnectorCredentialRow[]>([])
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [draftByRef, setDraftByRef] = useState<Record<string, string>>({})
  const [busyRef, setBusyRef] = useState<string | null>(null)
  const [customRefId, setCustomRefId] = useState('')
  const [customSecret, setCustomSecret] = useState('')

  const reload = useCallback(async () => {
    setLoading(true)
    setError(null)
    try {
      const next = await client.listLoopConnectorCredentials()
      setRows(next)
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    } finally {
      setLoading(false)
    }
  }, [client])

  useEffect(() => {
    void reload()
  }, [reload])

  if (!project) {
    return (
      <section className={styles.section}>
        <p className={styles.help}>{ts('settings.connectorCredentials.noProject')}</p>
      </section>
    )
  }

  const handleSave = async (credentialRefId: string) => {
    const secret = (draftByRef[credentialRefId] ?? '').trim()
    if (!secret) {
      pushToast({
        type: 'error',
        message: ts('settings.connectorCredentials.secretRequired'),
      })
      return
    }
    setBusyRef(credentialRefId)
    try {
      await client.setLoopConnectorCredential(credentialRefId, secret)
      setDraftByRef((prev) => {
        const next = { ...prev }
        delete next[credentialRefId]
        return next
      })
      pushToast({
        type: 'info',
        message: ts('settings.connectorCredentials.saved'),
      })
      await reload()
    } catch (err) {
      pushToast({
        type: 'error',
        message:
          err instanceof Error
            ? err.message
            : ts('settings.connectorCredentials.saveFailed'),
      })
    } finally {
      setBusyRef(null)
    }
  }

  const handleDelete = async (credentialRefId: string) => {
    setBusyRef(credentialRefId)
    try {
      await client.deleteLoopConnectorCredential(credentialRefId)
      pushToast({
        type: 'info',
        message: ts('settings.connectorCredentials.removed'),
      })
      await reload()
    } catch (err) {
      pushToast({
        type: 'error',
        message:
          err instanceof Error
            ? err.message
            : ts('settings.connectorCredentials.removeFailed'),
      })
    } finally {
      setBusyRef(null)
    }
  }

  const handleAddCustom = async () => {
    const credentialRefId = customRefId.trim()
    const secret = customSecret.trim()
    if (!credentialRefId || !secret) {
      pushToast({
        type: 'error',
        message: ts('settings.connectorCredentials.customRequired'),
      })
      return
    }
    setBusyRef(credentialRefId)
    try {
      await client.setLoopConnectorCredential(credentialRefId, secret)
      setCustomRefId('')
      setCustomSecret('')
      pushToast({
        type: 'info',
        message: ts('settings.connectorCredentials.saved'),
      })
      await reload()
    } catch (err) {
      pushToast({
        type: 'error',
        message:
          err instanceof Error
            ? err.message
            : ts('settings.connectorCredentials.saveFailed'),
      })
    } finally {
      setBusyRef(null)
    }
  }

  return (
    <section className={styles.section}>
      <p className={styles.help}>{ts('settings.connectorCredentials.help')}</p>
      {error ? <p className={credStyles.error}>{error}</p> : null}
      {loading && rows.length === 0 ? (
        <p className={styles.hint}>{ts('settings.connectorCredentials.loading')}</p>
      ) : null}

      <SettingsGroup label={ts('settings.connectorCredentials.catalogTitle')}>
        <div className={styles.list}>
          {rows.map((row) => (
            <div key={row.credentialRefId} className={styles.row}>
              <div className={credStyles.rowMain}>
                <div className={styles.rowTitle}>{row.displayName}</div>
                <div className={styles.rowMeta}>
                  {row.credentialRefId}
                  {' · '}
                  {row.configured
                    ? ts('settings.connectorCredentials.configured')
                    : ts('settings.connectorCredentials.notConfigured')}
                  {row.updatedAt
                    ? ` · ${ts('settings.connectorCredentials.updatedAt', {
                        at: new Date(row.updatedAt).toLocaleString(),
                      })}`
                    : ''}
                </div>
                <div className={credStyles.secretRow}>
                  <TextInput
                    type="password"
                    autoComplete="off"
                    value={draftByRef[row.credentialRefId] ?? ''}
                    placeholder={
                      row.configured
                        ? ts('settings.connectorCredentials.rotatePlaceholder')
                        : ts('settings.connectorCredentials.secretPlaceholder')
                    }
                    onChange={(event) =>
                      setDraftByRef((prev) => ({
                        ...prev,
                        [row.credentialRefId]: event.target.value,
                      }))
                    }
                    aria-label={ts('settings.connectorCredentials.secretLabel', {
                      name: row.displayName,
                    })}
                  />
                  <Button
                    type="button"
                    variant="secondary"
                    disabled={busyRef === row.credentialRefId}
                    onClick={() => void handleSave(row.credentialRefId)}
                  >
                    {row.configured
                      ? ts('settings.connectorCredentials.update')
                      : ts('settings.connectorCredentials.save')}
                  </Button>
                  {row.configured ? (
                    <Button
                      type="button"
                      variant="ghost"
                      disabled={busyRef === row.credentialRefId}
                      aria-label={ts('settings.connectorCredentials.remove')}
                      onClick={() => void handleDelete(row.credentialRefId)}
                    >
                      <Trash2 size={14} aria-hidden />
                    </Button>
                  ) : null}
                </div>
              </div>
            </div>
          ))}
        </div>
      </SettingsGroup>

      <SettingsGroup label={ts('settings.connectorCredentials.customTitle')}>
        <p className={styles.hint}>{ts('settings.connectorCredentials.customHelp')}</p>
        <div className={credStyles.customForm}>
          <label className={styles.label}>
            {ts('settings.connectorCredentials.refIdLabel')}
            <TextInput
              value={customRefId}
              placeholder={ts('settings.connectorCredentials.refIdPlaceholder')}
              onChange={(event) => setCustomRefId(event.target.value)}
            />
          </label>
          <label className={styles.label}>
            {ts('settings.connectorCredentials.secretLabel', { name: 'custom' })}
            <TextInput
              type="password"
              autoComplete="off"
              value={customSecret}
              placeholder={ts('settings.connectorCredentials.secretPlaceholder')}
              onChange={(event) => setCustomSecret(event.target.value)}
            />
          </label>
          <Button
            type="button"
            variant="secondary"
            disabled={busyRef !== null}
            onClick={() => void handleAddCustom()}
          >
            <KeyRound size={14} aria-hidden />
            {ts('settings.connectorCredentials.addCustom')}
          </Button>
        </div>
      </SettingsGroup>
    </section>
  )
}
