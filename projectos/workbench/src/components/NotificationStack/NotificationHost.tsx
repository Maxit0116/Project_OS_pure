import { useEffect, type MouseEventHandler, type PointerEventHandler } from 'react'
import { createPortal } from 'react-dom'
import NotificationStack from './NotificationStack'
import NotificationStorageCenter from './NotificationStorageCenter'
import ToastContainer from '../ui/ToastContainer'
import { useNotificationStorageShortcut } from '../../hooks/useNotificationStorageShortcut'
import { registerNotificationSwipeInteraction } from '../../notifications/notificationSwipeInteraction'
import {
  holdAndResetInstantNotificationTimers,
  resumeInstantNotificationTimersAfterSwipe,
} from '../../state/notificationCenterStore'
import {
  holdAndResetToastDismissTimers,
  resumeToastDismissTimersAfterSwipe,
} from '../../state/workbenchStore'
import styles from './NotificationStack.module.css'

/**
 * Instant rail (banners + toasts) + Mac-style storage center (shortcut).
 * Portaled to document.body so paint/hit-testing always beat the AI Chat sidebar,
 * including under Function Map shellChromeBleed stacking.
 */
export default function NotificationHost({ showStack = true }: { showStack?: boolean }) {
  useNotificationStorageShortcut()
  useEffect(() => {
    return registerNotificationSwipeInteraction({
      resetAndHold: () => {
        holdAndResetInstantNotificationTimers()
        holdAndResetToastDismissTimers()
      },
      resumeAll: () => {
        resumeInstantNotificationTimersAfterSwipe()
        resumeToastDismissTimersAfterSwipe()
      },
    })
  }, [])

  const guardChatClickThrough: PointerEventHandler<HTMLDivElement> = (event) => {
    event.stopPropagation()
  }
  const guardChatClick: MouseEventHandler<HTMLDivElement> = (event) => {
    event.stopPropagation()
  }

  if (typeof document === 'undefined') return null

  return createPortal(
    <>
      <div
        className={styles.host}
        data-notification-host=""
        onPointerDown={guardChatClickThrough}
        onPointerUp={guardChatClickThrough}
        onClick={guardChatClick}
      >
        {showStack ? <NotificationStack /> : null}
        <ToastContainer />
      </div>
      {showStack ? <NotificationStorageCenter /> : null}
    </>,
    document.body,
  )
}
