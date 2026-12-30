import { useCallback, useEffect, useRef, useState } from 'react'
import { Check, ChevronRight, Info, AlertTriangle, X, type LucideIcon, CircleX } from 'lucide-react'
import { useNotificationSwipe } from '../../hooks/useNotificationSwipe'
import { useI18n } from '../../i18n'
import { useWorkbenchStore } from '../../state/workbenchStore'
import styles from './Toast.module.css'

export type ToastType = 'success' | 'info' | 'warning' | 'error'

export interface ToastAction {
  label: string
  onClick: () => void
}

export interface ToastItem {
  id: string
  type: ToastType
  message: string
  action?: ToastAction
}

interface Props {
  toast: ToastItem
  onDismiss: (id: string) => void
}

const TYPE_ICON: Record<ToastType, LucideIcon> = {
  success: Check,
  info: Info,
  warning: AlertTriangle,
  error: CircleX,
}

export default function Toast({ toast, onDismiss }: Props) {
  const { ts } = useI18n()
  const IconComponent = TYPE_ICON[toast.type]
  const pauseToastDismiss = useWorkbenchStore((s) => s.pauseToastDismiss)
  const resumeToastDismiss = useWorkbenchStore((s) => s.resumeToastDismiss)

  const finishDismiss = useCallback(() => {
    window.setTimeout(() => onDismiss(toast.id), 220)
  }, [onDismiss, toast.id])

  const {
    offset: dragOffset,
    phase,
    pressureRatio,
    transitionStyle,
    swipeHandlers,
    bindSwipeSurface,
    beginExitRight,
  } = useNotificationSwipe({
    mode: 'toast',
    followTransform: (next) => `translateX(${next}px)`,
    onDismissRight: finishDismiss,
  })
  const toastRef = useRef<HTMLDivElement | null>(null)
  const [entered, setEntered] = useState(false)
  const setToastNode = useCallback(
    (node: HTMLDivElement | null) => {
      toastRef.current = node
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

  const animateDismiss = () => {
    beginExitRight()
    finishDismiss()
  }

  const motionClass =
    phase === 'following' ? styles.following : phase === 'snapping' ? styles.snapping : ''
  const swipeOpacity = dragOffset > 0 ? Math.max(0.65, 1 - pressureRatio * 0.35) : 1
  const pressureHintOpacity = pressureRatio > 0.3 ? (pressureRatio - 0.3) / 0.7 : 0

  return (
    <div
      ref={setToastNode}
      className={`${styles.toast} ${entered ? styles.entered : ''} ${motionClass} ${phase === 'exiting-right' ? styles.dismissing : ''}`}
      style={{
        transform: `translateX(${dragOffset}px)`,
        opacity: swipeOpacity,
        ...transitionStyle,
      }}
      onAnimationEnd={(event) => {
        if (event.target !== event.currentTarget) return
        setEntered(true)
      }}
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
      {toast.action ? (
        <button
          type="button"
          className={styles.action}
          data-no-swipe
          onClick={() => {
            toast.action?.onClick()
            animateDismiss()
          }}
        >
          {toast.action.label}
        </button>
      ) : null}
      <div className={styles.pressureHint} aria-hidden style={{ opacity: pressureHintOpacity }}>
        <ChevronRight size={12} strokeWidth={1.75} />
      </div>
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
