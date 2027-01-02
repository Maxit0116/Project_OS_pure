import { useEffect, type MouseEventHandler, type PointerEventHandler } from 'react'
import { createPortal } from 'react-dom'
import NotificationStack from './NotificationStack'
import NotificationStorageCenter from './NotificationStorageCenter'
import ToastContainer from '../ui/ToastContainer'
import DiffReadyBannerHost from '../DiffReadyBanner/DiffReadyBannerHost'
import { useNotificationStorageShortcut } from '../../hooks/useNotificationStorageShortcut'
import { registerNotificationSwipeInteraction } from '../../notifications/notificationSwipeInteraction'
import {
  holdAndResetInstantNotificationTimers,
  resumeInstantNotificationTimersAfterSwipe,
  useNotificationCenterStore,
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
  const storageOpen = useNotificationCenterStore((s) => s.storageCenterOpen)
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

  // Notification Center owns the rail while open; otherwise keep toasts visible even
  // on the welcome shell (showStack=false), and only mount live stacks when allowed.
  const showInstantRail = !storageOpen

  return createPortal(
    <>
      {showInstantRail ? (
        <div
          className={styles.host}
          data-notification-host=""
          onPointerDown={guardChatClickThrough}
          onPointerUp={guardChatClickThrough}
          onClick={guardChatClick}
        >
          {showStack ? <NotificationStack /> : null}
          {showStack ? <DiffReadyBannerHost /> : null}
          <ToastContainer />
        </div>
      ) : null}
      {showStack ? <NotificationStorageCenter /> : null}
    </>,
    document.body,
  )
}
