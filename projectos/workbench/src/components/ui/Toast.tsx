import { useCallback } from 'react'
import { Check, Info, AlertTriangle, X, type LucideIcon } from 'lucide-react'
import { useNotificationSwipe } from '../../hooks/useNotificationSwipe'
import { useI18n } from '../../i18n'
import { useWorkbenchStore } from '../../state/workbenchStore'
import styles from './Toast.module.css'

export type ToastType = 'success' | 'info' | 'warning' | 'error'

export interface ToastItem {
  id: string
  type: ToastType
  message: string
}

interface Props {
  toast: ToastItem
  onDismiss: (id: string) => void
}

const TYPE_ICON: Record<ToastType, LucideIcon> = {
  success: Check,
  info: Info,
  warning: AlertTriangle,
  error: AlertTriangle,
}

export default function Toast({ toast, onDismiss }: Props) {
  const { ts } = useI18n()
  const IconComponent = TYPE_ICON[toast.type]
  const pauseToastDismiss = useWorkbenchStore((s) => s.pauseToastDismiss)
  const resumeToastDismiss = useWorkbenchStore((s) => s.resumeToastDismiss)

  const finishDismiss = useCallback(() => {
    window.setTimeout(() => onDismiss(toast.id), 180)
  }, [onDismiss, toast.id])

  const { offset: dragOffset, phase, swipeHandlers, beginExitRight } = useNotificationSwipe({
    mode: 'toast',
    allowLeftReveal: false,
    onDismissRight: finishDismiss,
  })

  const animateDismiss = () => {
    beginExitRight()
    finishDismiss()
  }

  return (
    <div
      className={`${styles.toast} ${phase === 'exiting-right' ? styles.dismissing : ''}`}
      style={{ transform: `translateX(${dragOffset}px)` }}
      role="status"
      data-toast-type={toast.type}
      data-swipe-surface
      data-notification-surface=""
      onPointerEnter={() => pauseToastDismiss(toast.id)}
      onPointerLeave={() => resumeToastDismiss(toast.id)}
      {...swipeHandlers}
      onPointerDown={(event) => {
        event.stopPropagation()
        swipeHandlers.onPointerDown(event)
      }}
      onClick={(event) => event.stopPropagation()}
    >
      <IconComponent className={styles.icon} size={14} strokeWidth={1.75} aria-hidden />
      <span className={styles.message}>{toast.message}</span>
      <button
        type="button"
        className={styles.dismiss}
        data-no-swipe
        onClick={animateDismiss}
        aria-label={ts('notificationCenter.dismiss')}
      >
        <X size={12} strokeWidth={1.75} aria-hidden />
      </button>
    </div>
  )
}

export type { LucideIcon }
