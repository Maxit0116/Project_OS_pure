import { useI18n } from '../../i18n'
import {
  NOTIFICATION_DEV_SAMPLE_RUN_ID,
  NOTIFICATION_STACK_MAX_HEIGHT_PX,
  type NotificationStackGroup,
} from '../../notifications/notificationCenterTypes'
import {
  useNotificationCenterStore,
  type NotificationStackBucket,
} from '../../state/notificationCenterStore'
import { useWorkbenchStore } from '../../state/workbenchStore'
import NotificationCard from './NotificationCard'
import styles from './NotificationStack.module.css'

interface Props {
  bucket: NotificationStackBucket
  /**
   * `instant` — live banners only (active). `storage` — shelved stacks in the center.
   */
  mode?: 'instant' | 'storage'
}

function groupLabelKey(group: NotificationStackGroup): string {
  return `notificationCenter.group.${group}`
}

export default function NotificationTypeStack({ bucket, mode = 'instant' }: Props) {
  const { ts } = useI18n()
  const expanded = useNotificationCenterStore((s) => Boolean(s.expandedGroups[bucket.group]))
  const setGroupExpanded = useNotificationCenterStore((s) => s.setGroupExpanded)
  const archiveNotification = useNotificationCenterStore((s) => s.archiveNotification)
  const removeNotification = useNotificationCenterStore((s) => s.removeNotification)
  const activateNotification = useNotificationCenterStore((s) => s.activateNotification)
  const navigateFromAgentNotification = useWorkbenchStore((s) => s.navigateFromAgentNotification)
  const beginFirstPrinciplesFromVision = useWorkbenchStore((s) => s.beginFirstPrinciplesFromVision)
  const setAskSubMode = useWorkbenchStore((s) => s.setAskSubMode)
  const dismissFirstPrinciplesSuggest = useWorkbenchStore((s) => s.dismissFirstPrinciplesSuggest)

  const { active, archived, group } = bucket
  const items = mode === 'storage' ? archived : active
  if (items.length === 0) return null

  const handleActivate = (id: string) => {
    const item = activateNotification(id)
    if (!item) return
    if (item.runIds.includes(NOTIFICATION_DEV_SAMPLE_RUN_ID)) return
    if (item.kind === 'first_principles_suggest') {
      const vision = item.visionText?.trim()
      if (vision) void beginFirstPrinciplesFromVision(vision)
      else setAskSubMode('first_principles')
      return
    }
    if (item.destination === 'none') return
    void navigateFromAgentNotification(item.destination, item.runIds[0], item.decisionId)
  }

  const handleIgnore = (id: string) => {
    const item = useNotificationCenterStore.getState().items.find((row) => row.id === id)
    removeNotification(id)
    if (item?.runIds.includes(NOTIFICATION_DEV_SAMPLE_RUN_ID)) return
    dismissFirstPrinciplesSuggest()
  }

  const collapsed = !expanded && items.length > 1
  const visible = collapsed ? items.slice(0, 3) : items

  return (
    <section className={styles.typeStack} aria-label={ts(groupLabelKey(group))}>
      <div className={styles.typeHeader}>
        <span className={styles.typeTitle}>{ts(groupLabelKey(group))}</span>
        <span className={styles.typeCount}>
          {mode === 'storage'
            ? ts('notificationCenter.archivedOnlyCount', { count: items.length })
            : ts('notificationCenter.activeCount', { count: items.length })}
        </span>
        {items.length > 1 ? (
          <button
            type="button"
            className={styles.collapseBtn}
            onClick={() => setGroupExpanded(group, !expanded)}
          >
            {expanded
              ? ts('notificationCenter.collapseStack')
              : ts('notificationCenter.expandStack', { count: items.length })}
          </button>
        ) : null}
      </div>

      {collapsed ? (
        <div className={styles.stack} style={{ minHeight: 88 + Math.min(items.length - 1, 2) * 10 }}>
          {visible.map((notification, index) => (
            <NotificationCard
              key={notification.id}
              notification={notification}
              stacked
              stackIndex={index}
              muted={mode === 'storage'}
              onExpandStack={() => setGroupExpanded(group, true)}
              onActivate={handleActivate}
              onArchive={archiveNotification}
              onDelete={() => removeNotification(notification.id)}
              onIgnore={
                notification.kind === 'first_principles_suggest' ? handleIgnore : undefined
              }
            />
          ))}
        </div>
      ) : (
        <div className={styles.expanded} style={{ maxHeight: NOTIFICATION_STACK_MAX_HEIGHT_PX }}>
          <div className={styles.expandedList}>
            {visible.map((notification) => (
              <NotificationCard
                key={notification.id}
                notification={notification}
                muted={mode === 'storage'}
                onActivate={handleActivate}
                onArchive={archiveNotification}
                onDelete={() => removeNotification(notification.id)}
                onIgnore={
                  notification.kind === 'first_principles_suggest' ? handleIgnore : undefined
                }
              />
            ))}
          </div>
        </div>
      )}
    </section>
  )
}
