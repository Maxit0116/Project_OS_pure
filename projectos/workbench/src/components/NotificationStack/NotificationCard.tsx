import { useCallback, useEffect, useRef, useState, type PointerEvent as ReactPointerEvent } from 'react'
import { Bell, ChevronRight, FileDiff, Lightbulb, MessageSquareWarning, X } from 'lucide-react'
import { useNotificationSwipe } from '../../hooks/useNotificationSwipe'
import { useI18n } from '../../i18n'
import type { AppNotification } from '../../notifications/notificationCenterTypes'
import { NOTIFICATION_SWIPE_RIGHT_TRAVEL_MAX_PX } from '../../notifications/notificationCenterTypes'
import { useNotificationCenterStore } from '../../state/notificationCenterStore'
import styles from './NotificationStack.module.css'

interface Props {
  notification: AppNotification
  stacked?: boolean
  stackIndex?: number
  muted?: boolean
  /** Shared expand/collapse FLIP is running; swipe stays paused. */
  stackAnimating?: boolean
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
 * - Swipe / drag left → hard stop, snap back, restart linger
 * - Swipe / drag right → shelve only after release past threshold
 * - No left Clear rail
 * - Hover pauses instant auto-shelve / ephemeral timers
 */
export default function NotificationCard({
  notification,
  stacked = false,
  stackIndex = 0,
  muted = false,
  stackAnimating = false,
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
  const [entered, setEntered] = useState(false)
  const Icon = iconFor(notification)
  const interactive = !stacked || stackIndex === 0
  const isFpSuggest = notification.kind === 'first_principles_suggest'

  const finishArchive = useCallback(() => {
    window.setTimeout(() => onArchive(notification.id), 220)
  }, [notification.id, onArchive])

  const finishDelete = useCallback(() => {
    window.setTimeout(() => onDelete(), 220)
  }, [onDelete])

  const {
    offset: dragOffset,
    phase,
    pressureRatio,
    transitionStyle,
    beginExitLeft,
    shouldIgnoreClick,
    bindSwipeSurface,
    swipeHandlers,
  } = useNotificationSwipe({
    mode: 'stack',
    enabled: interactive && !stackAnimating,
    // Live Date.now() eligibility is evaluated at settle via createdAt — never a
    // stale render-time boolean frozen when setEntered(true) fires at 240ms.
    canDismissRight: true,
    createdAt: muted || notification.ephemeral ? undefined : notification.createdAt,
    followTransform: (next) =>
      stacked
        ? `translateY(${stackIndex * 10}px) scale(${1 - stackIndex * 0.04}) translateX(${next}px)`
        : `translateX(${next}px)`,
    onDismissRight: () => {
      // Archived/muted cards: right-swipe clears. Active: shelve into storage.
      if (muted || notification.status === 'archived') finishDelete()
      else finishArchive()
    },
  })
  const setCardNode = useCallback(
    (node: HTMLDivElement | null) => {
      bindSwipeSurface(node)
    },
    [bindSwipeSurface],
  )

  useEffect(() => {
    if (phase !== 'idle') setEntered(true)
  }, [phase])

  useEffect(() => {
    const timer = window.setTimeout(() => setEntered(true), 240)
    return () => window.clearTimeout(timer)
  }, [])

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

  const motionClass =
    phase === 'following'
      ? styles.following
      : phase === 'snapping'
        ? styles.snapping
        : ''
  const exitClass =
    phase === 'exiting-right'
      ? styles.archiving
      : phase === 'exiting-left'
        ? styles.deleting
        : ''

  // Progressive opacity: fade toward 0 as the card slides off-screen (full travel).
  const swipeOpacity =
    stacked || muted
      ? undefined
      : dragOffset > 0
        ? Math.max(
            0.08,
            1 - Math.min(1, dragOffset / NOTIFICATION_SWIPE_RIGHT_TRAVEL_MAX_PX) * 0.92,
          )
        : 1

  // The pressure hint is always in the DOM (position: absolute — no layout impact).
  // We control visibility via opacity only, eliminating DOM insertion mid-drag jank.
  const pressureHintOpacity =
    !stacked && !muted && pressureRatio > 0.3 ? (pressureRatio - 0.3) / 0.7 : 0

  return (
    <div
      ref={shellRef}
      className={`${styles.cardShell} ${
        stacked ? (stackIndex === 0 ? styles.stackedFront : styles.stackedBehind) : ''
      } ${muted ? styles.mutedCard : ''} ${
        phase === 'following' || phase === 'snapping' || exitClass ? styles.swiping : ''
      } ${stackAnimating ? styles.stackAnimating : ''}`}
      style={{
        zIndex: Math.max(1, 20 - stackIndex),
      }}
      data-stack-flip={notification.id}
      onPointerEnter={handleHoverPause}
      onPointerLeave={handleHoverResume}
      onPointerDown={(event) => event.stopPropagation()}
      onClick={(event) => {
        event.stopPropagation()
        if (!stacked || stackAnimating || !onExpandStack) return
        const target = event.target as HTMLElement
        if (target.closest('[data-no-swipe]')) return
        if (interactive && shouldIgnoreClick()) return
        onExpandStack()
      }}
      data-notification-surface=""
    >
      <div
        ref={interactive ? setCardNode : undefined}
        className={`${styles.card} ${entered ? styles.entered : ''} ${motionClass} ${exitClass}`}
        style={{
          transform: stackTransform,
          opacity: stacked
            ? Math.max(0.55, 1 - stackIndex * 0.18)
            : swipeOpacity,
          ...transitionStyle,
        }}
        role="status"
        data-swipe-surface
        onAnimationEnd={(event) => {
          if (event.target !== event.currentTarget) return
          setEntered(true)
        }}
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

        {/* Mac-style right-swipe pressure hint: always in DOM, opacity-only transition. */}
        <div
          className={styles.pressureHint}
          aria-hidden
          style={{ opacity: pressureHintOpacity }}
        >
          <ChevronRight size={14} strokeWidth={1.75} />
        </div>

        {isFpSuggest && !muted ? (
          <div className={styles.suggestBody}>
            <button
              type="button"
              className={styles.suggestCopy}
              onClick={handlePrimaryClick}
            >
              <Icon className={styles.icon} size={14} strokeWidth={1.75} aria-hidden />
              <div className={styles.text}>
                <span className={styles.title}>{notification.title}</span>
                <span className={styles.body}>{notification.body}</span>
              </div>
            </button>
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
