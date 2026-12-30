import { useMemo } from 'react'
import { useI18n } from '../../i18n'
import {
  selectNotificationStacks,
  useNotificationCenterStore,
} from '../../state/notificationCenterStore'
import NotificationTypeStack from './NotificationTypeStack'
import styles from './NotificationStack.module.css'

/** Instant notification rail — active banners only (auto-shelve into storage). */
export default function NotificationStack() {
  const { ts } = useI18n()
  const items = useNotificationCenterStore((s) => s.items)
  const stacks = useMemo(
    () => selectNotificationStacks(items.filter((item) => !item.silent)),
    [items],
  )
  const liveStacks = stacks.filter((bucket) => bucket.active.length > 0)
  if (liveStacks.length === 0) return null

  return (
    <div
      className={styles.rail}
      data-notification-surface=""
      aria-label={ts('notificationCenter.stackLabel')}
    >
      {liveStacks.map((bucket) => (
        <NotificationTypeStack key={bucket.group} bucket={bucket} mode="instant" />
      ))}
    </div>
  )
}
