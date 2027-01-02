import { useRef } from 'react'
import { useI18n } from '../../i18n'
import {
  openSessionReviewNotification,
  sessionReviewForNotification,
} from '../../notifications/sessionReviewNotification'
import { useNotificationStackMotion } from '../../hooks/useNotificationStackMotion'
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
  const motionRootRef = useRef<HTMLDivElement>(null)

  const { active, archived, group } = bucket
  const items = mode === 'storage' ? archived : active
  const { layoutExpanded, motion, animating } = useNotificationStackMotion({
    expanded,
    itemCount: items.length,
    rootRef: motionRootRef,
  })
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
    const review = sessionReviewForNotification(item)
    if (review) {
      void openSessionReviewNotification(review)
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

  const collapsed = !layoutExpanded && items.length > 1
  // Keep tucked cards mounted while collapsing so they can slide back into the pile.
  const visible = collapsed && motion !== 'collapsing' ? items.slice(0, 3) : items
  const showExpandedChrome = layoutExpanded || motion === 'expanding'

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
            className={`${styles.collapseBtn} ${showExpandedChrome ? styles.collapseBtnExpanded : ''}`}
            aria-expanded={expanded}
            disabled={animating}
            onClick={() => setGroupExpanded(group, !expanded)}
          >
            {showExpandedChrome
              ? ts('notificationCenter.collapseStack')
              : ts('notificationCenter.expandStack', { count: items.length })}
          </button>
        ) : null}
      </div>

      <div
        className={
          collapsed
            ? undefined
            : `${styles.expanded} ${animating ? styles.expandedAnimating : ''}`
        }
        style={
          collapsed ? undefined : { maxHeight: animating ? undefined : NOTIFICATION_STACK_MAX_HEIGHT_PX }
        }
      >
        <div
          ref={motionRootRef}
          className={`${collapsed ? `${styles.stack} ${styles.collapsedStack}` : styles.expandedList} ${
            styles.stackMotion
          } ${animating ? styles.stackMotionActive : ''}`}
          data-peek={collapsed ? Math.min(items.length - 1, 2) : undefined}
          onClick={
            collapsed
              ? () => {
                  if (!animating) setGroupExpanded(group, true)
                }
              : undefined
          }
        >
          {visible.map((notification, index) => (
            <NotificationCard
              key={notification.id}
              notification={notification}
              stacked={collapsed}
              stackIndex={collapsed ? Math.min(index, 2) : 0}
              muted={mode === 'storage'}
              stackAnimating={animating}
              onExpandStack={() => {
                if (!animating) setGroupExpanded(group, true)
              }}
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
    </section>
  )
}
