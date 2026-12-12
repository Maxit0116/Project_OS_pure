import { useCallback, useRef, type PointerEvent as ReactPointerEvent } from 'react'
import { Bell, FileDiff, Lightbulb, MessageSquareWarning, X } from 'lucide-react'
import { useNotificationSwipe } from '../../hooks/useNotificationSwipe'
import { useI18n } from '../../i18n'
import { canGestureDismiss } from '../../notifications/notificationGestures'
import type { AppNotification } from '../../notifications/notificationCenterTypes'
import { useNotificationCenterStore } from '../../state/notificationCenterStore'
import styles from './NotificationStack.module.css'

interface Props {
  notification: AppNotification
  stacked?: boolean
  stackIndex?: number
  muted?: boolean
  /** Collapsed pile: primary click expands the typed stack (Mac). */
  onExpandStack?: () => void
  onActivate: (id: string) => void
  /** Right-swipe / soft dismiss → shelve into storage center. */
  onArchive: (id: string) => void
  /** × button → hard delete. */
  onDelete: () => void
  onIgnore?: (id: string) => void
}

function iconFor(notification: AppNotification) {
  if (notification.kind === 'first_principles_suggest') return Lightbulb
  if (notification.kind === 'agent_diff') return FileDiff
  if (notification.kind === 'decision' || notification.kind === 'toast_warning') {
    return MessageSquareWarning
  }
  return Bell
}

/**
 * Mac-inspired notification card:
 * - × (top-right) → delete
 * - Swipe / drag right → shelve (收起)
 * - No left Clear rail
 * - Hover pauses instant auto-shelve / ephemeral timers
 */
export default function NotificationCard({
  notification,
  stacked = false,
  stackIndex = 0,
  muted = false,
  onExpandStack,
  onActivate,
  onArchive,
  onDelete,
  onIgnore,
}: Props) {
  const { ts } = useI18n()
  const pauseAutoDismiss = useNotificationCenterStore((s) => s.pauseAutoDismiss)
  const resumeAutoDismiss = useNotificationCenterStore((s) => s.resumeAutoDismiss)
  const shellRef = useRef<HTMLDivElement>(null)
  const Icon = iconFor(notification)
  const interactive = !stacked || stackIndex === 0
  const isFpSuggest = notification.kind === 'first_principles_suggest'
  const canSwipeShelve =
    !muted && (notification.ephemeral || canGestureDismiss(notification.createdAt))

  const finishArchive = useCallback(() => {
    window.setTimeout(() => onArchive(notification.id), 200)
  }, [notification.id, onArchive])

  const finishDelete = useCallback(() => {
    window.setTimeout(() => onDelete(), 200)
  }, [onDelete])

  const {
    offset: dragOffset,
    phase,
    beginExitLeft,
    shouldIgnoreClick,
    swipeHandlers,
  } = useNotificationSwipe({
    mode: 'stack',
    enabled: interactive,
    canDismissRight: muted ? true : canSwipeShelve,
    allowLeftReveal: false,
    onDismissRight: () => {
      // Archived/muted cards: right-swipe clears. Active: shelve into storage.
      if (muted || notification.status === 'archived') finishDelete()
      else finishArchive()
    },
  })

  const deleteViaButton = useCallback(() => {
    beginExitLeft()
    finishDelete()
  }, [beginExitLeft, finishDelete])

  const handlePrimaryClick = () => {
    if (shouldIgnoreClick()) return
    if (stacked && stackIndex === 0 && onExpandStack) {
      onExpandStack()
      return
    }
    onActivate(notification.id)
  }

  const handleHoverPause = () => {
    pauseAutoDismiss(notification.id)
  }

  const handleHoverResume = () => {
    resumeAutoDismiss(notification.id)
  }

  const actionLabel =
    notification.kind === 'first_principles_suggest'
      ? ts('firstPrinciples.suggestStart')
      : notification.destination === 'ask'
        ? ts('diffReadyNotify.viewAnswerAction')
        : notification.destination === 'reminder'
          ? ts('diffReadyNotify.openReminderAction')
          : notification.destination === 'decisions'
            ? ts('notificationCenter.openDecisionAction')
            : notification.destination === 'diff'
              ? ts('diffReadyNotify.reviewAction')
              : ts('notificationCenter.openAction')

  const stackTransform = stacked
    ? `translateY(${stackIndex * 10}px) scale(${1 - stackIndex * 0.04}) translateX(${dragOffset}px)`
    : `translateX(${dragOffset}px)`

  const exitClass =
    phase === 'exiting-right'
      ? styles.archiving
      : phase === 'exiting-left'
        ? styles.deleting
        : ''

  return (
    <div
      ref={shellRef}
      className={`${styles.cardShell} ${stacked ? styles.stackedCard : ''} ${
        muted ? styles.mutedCard : ''
      }`}
      style={{
        zIndex: Math.max(1, 20 - stackIndex),
      }}
      onPointerEnter={handleHoverPause}
      onPointerLeave={handleHoverResume}
      onPointerDown={(event) => event.stopPropagation()}
      onClick={(event) => event.stopPropagation()}
      data-notification-surface=""
    >
      <div
        className={`${styles.card} ${exitClass}`}
        style={{
          transform: stackTransform,
          opacity: stacked ? Math.max(0.55, 1 - stackIndex * 0.18) : muted ? 0.78 : 1,
        }}
        role="status"
        data-swipe-surface
        {...(interactive ? swipeHandlers : {})}
        {...(interactive
          ? {
              onPointerDown: (event: ReactPointerEvent<HTMLDivElement>) => {
                event.stopPropagation()
                swipeHandlers.onPointerDown(event)
              },
            }
          : {})}
      >
        {interactive ? (
          <button
            type="button"
            className={styles.closeButton}
            data-no-swipe
            aria-label={ts('notificationCenter.delete')}
            onClick={(event) => {
              event.stopPropagation()
              deleteViaButton()
            }}
          >
            <X size={12} strokeWidth={1.75} aria-hidden />
          </button>
        ) : null}

        {isFpSuggest && !muted ? (
          <div className={styles.suggestBody}>
            <div className={styles.suggestCopy}>
              <Icon className={styles.icon} size={14} strokeWidth={1.75} aria-hidden />
              <div className={styles.text}>
                <span className={styles.title}>{notification.title}</span>
                <span className={styles.body}>{notification.body}</span>
              </div>
            </div>
            <div className={styles.suggestActions}>
              <button
                type="button"
                className={styles.suggestPrimary}
                data-no-swipe
                onClick={(event) => {
                  event.stopPropagation()
                  onActivate(notification.id)
                }}
              >
                {actionLabel}
              </button>
              {onIgnore ? (
                <button
                  type="button"
                  className={styles.suggestSecondary}
                  data-no-swipe
                  onClick={(event) => {
                    event.stopPropagation()
                    onIgnore(notification.id)
                  }}
                >
                  {ts('firstPrinciples.suggestDismiss')}
                </button>
              ) : null}
            </div>
          </div>
        ) : (
          <button type="button" className={styles.content} onClick={handlePrimaryClick}>
            <Icon className={styles.icon} size={14} strokeWidth={1.75} aria-hidden />
            <div className={styles.text}>
              <span className={styles.title}>{notification.title}</span>
              <span className={styles.body}>{notification.body}</span>
              {!muted && notification.destination !== 'none' ? (
                <span className={styles.action}>{actionLabel}</span>
              ) : null}
            </div>
          </button>
        )}
      </div>
    </div>
  )
}
