import { useEffect, useMemo } from 'react'
import { Bell, X } from 'lucide-react'
import { useI18n } from '../../i18n'
import {
  selectNotificationStacks,
  useNotificationCenterStore,
} from '../../state/notificationCenterStore'
import NotificationTypeStack from './NotificationTypeStack'
import styles from './NotificationStorageCenter.module.css'

/**
 * Mac-style Notification Center (storage): shelved messages in click-to-expand stacks.
 * Opened via shortcut (⌘⇧N / Ctrl+Shift+N).
 */
export default function NotificationStorageCenter() {
  const { ts } = useI18n()
  const open = useNotificationCenterStore((s) => s.storageCenterOpen)
  const setStorageCenterOpen = useNotificationCenterStore((s) => s.setStorageCenterOpen)
  const clearArchived = useNotificationCenterStore((s) => s.clearArchived)
  const items = useNotificationCenterStore((s) => s.items)
  const stacks = useMemo(() => selectNotificationStacks(items), [items])
  const storageStacks = stacks.filter((bucket) => bucket.archived.length > 0)
  const archivedCount = storageStacks.reduce((sum, bucket) => sum + bucket.archived.length, 0)

  useEffect(() => {
    if (!open) return undefined
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault()
        setStorageCenterOpen(false)
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [open, setStorageCenterOpen])

  if (!open) return null

  return (
    <div
      className={styles.root}
      data-notification-storage=""
      role="dialog"
      aria-label={ts('notificationCenter.storageTitle')}
    >
      <button
        type="button"
        className={styles.scrim}
        aria-label={ts('notificationCenter.storageClose')}
        onClick={() => setStorageCenterOpen(false)}
      />
      <aside className={styles.panel} data-notification-surface="">
        <header className={styles.header}>
          <div className={styles.headerCopy}>
            <Bell size={14} strokeWidth={1.75} aria-hidden />
            <div className={styles.headerText}>
              <span className={styles.title}>{ts('notificationCenter.storageTitle')}</span>
              <span className={styles.subtitle}>
                {ts('notificationCenter.storageHint', { count: archivedCount })}
              </span>
            </div>
          </div>
          <div className={styles.headerActions}>
            {archivedCount > 0 ? (
              <button
                type="button"
                className={styles.clearAll}
                onClick={() => clearArchived()}
              >
                {ts('notificationCenter.clearAll')}
              </button>
            ) : null}
            <button
              type="button"
              className={styles.close}
              aria-label={ts('notificationCenter.storageClose')}
              onClick={() => setStorageCenterOpen(false)}
            >
              <X size={14} strokeWidth={1.75} aria-hidden />
            </button>
          </div>
        </header>

        <div className={styles.body}>
          {storageStacks.length === 0 ? (
            <p className={styles.empty}>{ts('notificationCenter.storageEmpty')}</p>
          ) : (
            storageStacks.map((bucket) => (
              <NotificationTypeStack key={bucket.group} bucket={bucket} mode="storage" />
            ))
          )}
        </div>
      </aside>
    </div>
  )
}
