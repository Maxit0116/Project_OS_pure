import { useEffect, useId, useLayoutEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { BellRing } from 'lucide-react'
import { useI18n } from '../i18n'
import { useNotificationCenterStore } from '../state/notificationCenterStore'
import {
  runNotificationSample,
  type NotificationSampleScenario,
} from './notificationSample'
import styles from './NotificationSamplePanel.module.css'

interface Props {
  compact?: boolean
}

/**
 * DEV-ONLY entry + scenario panel for Mac-style notification UX.
 * Panel is portaled to document.body so it stacks above the AI Chat sidebar.
 */
export default function NotificationSamplePanel({ compact = false }: Props) {
  const { ts } = useI18n()
  const [open, setOpen] = useState(false)
  const [panelPos, setPanelPos] = useState<{ top: number; right: number } | null>(null)
  const wrapRef = useRef<HTMLDivElement>(null)
  const panelRef = useRef<HTMLDivElement>(null)
  const panelId = useId()
  const setStorageCenterOpen = useNotificationCenterStore((s) => s.setStorageCenterOpen)

  useLayoutEffect(() => {
    if (!open || !wrapRef.current) {
      setPanelPos(null)
      return
    }
    const update = () => {
      const rect = wrapRef.current?.getBoundingClientRect()
      if (!rect) return
      setPanelPos({
        top: rect.bottom + 8,
        right: Math.max(8, window.innerWidth - rect.right),
      })
    }
    update()
    window.addEventListener('resize', update)
    return () => window.removeEventListener('resize', update)
  }, [open])

  useEffect(() => {
    if (!open) return undefined
    const onPointer = (event: PointerEvent) => {
      const target = event.target as Node
      if (wrapRef.current?.contains(target)) return
      if (panelRef.current?.contains(target)) return
      setOpen(false)
    }
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setOpen(false)
    }
    window.addEventListener('pointerdown', onPointer, true)
    window.addEventListener('keydown', onKey)
    return () => {
      window.removeEventListener('pointerdown', onPointer, true)
      window.removeEventListener('keydown', onKey)
    }
  }, [open])

  const run = (scenario: NotificationSampleScenario) => {
    runNotificationSample(scenario)
  }

  const iconSize = compact ? 14 : 16

  const panel =
    open && panelPos
      ? createPortal(
          <div
            ref={panelRef}
            className={styles.panel}
            id={panelId}
            role="dialog"
            data-notification-sample-panel=""
            aria-label={ts('dev.notificationSample.title')}
            style={{ top: panelPos.top, right: panelPos.right }}
            onPointerDown={(event) => event.stopPropagation()}
            onClick={(event) => event.stopPropagation()}
          >
            <div className={styles.header}>
              <span className={styles.title}>{ts('dev.notificationSample.title')}</span>
              <span className={styles.hint}>{ts('dev.notificationSample.hint')}</span>
            </div>

            <div className={styles.section}>
              <span className={styles.sectionLabel}>{ts('dev.notificationSample.sectionBanners')}</span>
              <div className={styles.actions}>
                <button type="button" className={styles.action} onClick={() => run('single_ask')}>
                  {ts('dev.notificationSample.singleAsk')}
                </button>
                <button type="button" className={styles.action} onClick={() => run('diff_stack')}>
                  {ts('dev.notificationSample.diffStack')}
                </button>
                <button type="button" className={styles.action} onClick={() => run('mixed_groups')}>
                  {ts('dev.notificationSample.mixedGroups')}
                </button>
                <button type="button" className={styles.action} onClick={() => run('ephemeral_fp')}>
                  {ts('dev.notificationSample.ephemeralFp')}
                </button>
              </div>
            </div>

            <div className={styles.section}>
              <span className={styles.sectionLabel}>{ts('dev.notificationSample.sectionToasts')}</span>
              <div className={styles.actions}>
                <button type="button" className={styles.action} onClick={() => run('toast_success')}>
                  {ts('dev.notificationSample.toastSuccess')}
                </button>
                <button type="button" className={styles.action} onClick={() => run('toast_info')}>
                  {ts('dev.notificationSample.toastInfo')}
                </button>
                <button type="button" className={styles.action} onClick={() => run('toast_warning')}>
                  {ts('dev.notificationSample.toastWarning')}
                </button>
                <button type="button" className={styles.action} onClick={() => run('toast_error')}>
                  {ts('dev.notificationSample.toastError')}
                </button>
              </div>
            </div>

            <div className={styles.section}>
              <span className={styles.sectionLabel}>{ts('dev.notificationSample.sectionOps')}</span>
              <div className={styles.actions}>
                <button
                  type="button"
                  className={`${styles.action} ${styles.actionPrimary}`}
                  onClick={() => run('full_mac_pass')}
                >
                  {ts('dev.notificationSample.fullPass')}
                </button>
                <button
                  type="button"
                  className={styles.action}
                  onClick={() => {
                    setStorageCenterOpen(true)
                    setOpen(false)
                  }}
                >
                  {ts('dev.notificationSample.openStorage')}
                </button>
                <button
                  type="button"
                  className={`${styles.action} ${styles.actionDanger}`}
                  onClick={() => run('clear')}
                >
                  {ts('dev.notificationSample.clear')}
                </button>
              </div>
            </div>
          </div>,
          document.body,
        )
      : null

  return (
    <div className={styles.wrap} ref={wrapRef}>
      <button
        type="button"
        className={`${styles.trigger} ${compact ? styles.compactTrigger : ''} ${
          open ? styles.triggerOpen : ''
        }`}
        aria-label={ts('dev.notificationSample.trigger')}
        title={ts('dev.notificationSample.trigger')}
        aria-expanded={open}
        aria-controls={panelId}
        onClick={() => setOpen((value) => !value)}
      >
        <BellRing size={iconSize} strokeWidth={1.75} aria-hidden />
      </button>
      {panel}
    </div>
  )
}
