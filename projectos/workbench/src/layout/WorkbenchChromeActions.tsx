import { Bell, Crosshair, FlaskConical, MessageSquare, PanelLeft, Settings, SquarePen } from 'lucide-react'
import {
  countUnreadNotifications,
  openReminderNotifications,
} from '../notifications/openReminderNotifications'
import { useNotificationCenterStore } from '../state/notificationCenterStore'
import { useState } from 'react'
import { isDesktopApp } from '../data/clientMode'
import NotificationSamplePanel from '../dev/NotificationSamplePanel'
import GithubGraphSampleLauncher from '../components/GithubGraph/sample/GithubGraphSampleLauncher'
import DiagramGraphSampleLauncher from '../components/DiagramGraph/sample/DiagramGraphSampleLauncher'
import BrowserHtmlDocSampleLauncher from '../components/Browser/sample/BrowserHtmlDocSampleLauncher'
import ReminderGraphSampleLauncher from '../components/ReminderGraph/sample/ReminderGraphSampleLauncher'
import SessionGraphSampleLauncher from '../components/SessionGraph/sample/SessionGraphSampleLauncher'
import { useWorkbenchStore } from '../state/workbenchStore'
import { useProductLabStore } from '../state/productLabStore'
import { useI18n } from '../i18n'
import AccountMenu from './AccountMenu'
import { invokeMainPrompt } from '../components/MainPrompt/invokeMainPrompt'
import styles from './WorkbenchChromeActions.module.css'

interface Props {
  onOpenSettings: () => void
  /** Slightly smaller controls for the 28px desktop title bar. */
  compact?: boolean
}

export default function WorkbenchChromeActions({ onOpenSettings, compact = false }: Props) {
  const leftPanelOpen = useWorkbenchStore((s) => s.leftPanelOpen)
  const rightPanelOpen = useWorkbenchStore((s) => s.rightPanelOpen)
  const setLeftPanelOpen = useWorkbenchStore((s) => s.setLeftPanelOpen)
  const setRightPanelOpen = useWorkbenchStore((s) => s.setRightPanelOpen)
  const labActiveSessionId = useProductLabStore((s) => s.document.activeSessionId)
  const labActiveStatus = useProductLabStore((s) => {
    const id = s.document.activeSessionId
    if (!id) return null
    return s.document.sessions.find((session) => session.id === id)?.status ?? null
  })
  const labFindingCount = useProductLabStore((s) => s.openFindingCount)
  const toggleOrStartLab = useProductLabStore((s) => s.toggleOrStartLab)
  const labActive = Boolean(labActiveSessionId && labActiveStatus && labActiveStatus !== 'ended')
  const { ts } = useI18n()
  const [accountOpen, setAccountOpen] = useState(false)
  const hasProject = useWorkbenchStore((s) => Boolean(s.project))
  const unreadNotifications = useNotificationCenterStore((s) =>
    countUnreadNotifications(s.items),
  )
  const notificationLabel =
    unreadNotifications > 0
      ? `${ts('diffReadyNotify.openReminderAction')} — ${ts('notificationCenter.unreadEntry', {
          count: unreadNotifications,
        })}`
      : ts('diffReadyNotify.openReminderAction')

  const iconSize = compact ? 14 : 16
  const showSpatialPin = isDesktopApp()

  return (
    <div className={`${styles.actions} ${compact ? styles.compact : ''}`}>
      {import.meta.env.DEV ? <NotificationSamplePanel compact={compact} /> : null}
      {import.meta.env.DEV ? <GithubGraphSampleLauncher compact={compact} /> : null}
      {import.meta.env.DEV ? <DiagramGraphSampleLauncher compact={compact} /> : null}
      {import.meta.env.DEV ? <BrowserHtmlDocSampleLauncher compact={compact} /> : null}
      {import.meta.env.DEV ? <ReminderGraphSampleLauncher compact={compact} /> : null}
      {import.meta.env.DEV ? <SessionGraphSampleLauncher compact={compact} /> : null}
      {showSpatialPin && (
        <button
          type="button"
          className={styles.spatialPinBtn}
          onClick={() => void window.projectOS?.spatialPin.beginCapture()}
          title={ts('topBar.spatialPin')}
          aria-label={ts('topBar.spatialPin')}
        >
          <Crosshair size={iconSize} strokeWidth={1.75} aria-hidden />
        </button>
      )}
      <button
        type="button"
        className={styles.panelToggle}
        onClick={() => invokeMainPrompt()}
        aria-label={ts('topBar.mainPrompt')}
        title={ts('topBar.mainPrompt')}
      >
        <SquarePen size={iconSize} strokeWidth={1.75} aria-hidden />
      </button>
      <div className={styles.panelToggles}>
        {hasProject && unreadNotifications > 0 ? (
          <button
            type="button"
            className={styles.panelToggle}
            data-reminder-notifications=""
            onClick={() => void openReminderNotifications()}
            aria-label={notificationLabel}
            title={notificationLabel}
          >
            <Bell size={iconSize} strokeWidth={1.75} aria-hidden />
            <span className={styles.notificationBadge} aria-hidden>
              {unreadNotifications > 99 ? '99+' : unreadNotifications}
            </span>
          </button>
        ) : null}
        <button
          type="button"
          className={`${styles.panelToggle} ${leftPanelOpen ? styles.panelToggleActive : ''}`}
          onClick={() => setLeftPanelOpen(!leftPanelOpen)}
          aria-label={ts('topBar.toggleTree')}
          aria-pressed={leftPanelOpen}
          title={ts('tree.title')}
        >
          <PanelLeft size={iconSize} strokeWidth={1.75} aria-hidden />
        </button>
        <button
          type="button"
          className={`${styles.panelToggle} ${labActive ? styles.panelToggleActive : ''}`}
          onClick={() => void toggleOrStartLab()}
          aria-label={
            labActive ? ts('topBar.productLabActive') : ts('topBar.productLab')
          }
          aria-pressed={labActive}
          title={
            labActive ? ts('topBar.productLabActive') : ts('topBar.productLab')
          }
        >
          <FlaskConical size={iconSize} strokeWidth={1.75} aria-hidden />
          {labFindingCount > 0 ? (
            <span className={styles.labBadge} aria-hidden>
              {labFindingCount > 9 ? '9+' : labFindingCount}
            </span>
          ) : null}
        </button>
        <button
          type="button"
          className={`${styles.panelToggle} ${rightPanelOpen ? styles.panelToggleActive : ''}`}
          onClick={() => setRightPanelOpen(!rightPanelOpen)}
          aria-label={ts('topBar.toggleChat')}
          aria-pressed={rightPanelOpen}
          title={ts('rightTabs.chat')}
        >
          <MessageSquare size={iconSize} strokeWidth={1.75} aria-hidden />
        </button>
      </div>
      <AccountMenu
        open={accountOpen}
        onOpenChange={setAccountOpen}
        compact={compact}
      />
      <button
        type="button"
        className={styles.settingsBtn}
        onClick={onOpenSettings}
        title={ts('topBar.settings')}
        aria-label={ts('topBar.settings')}
      >
        <Settings size={iconSize} strokeWidth={1.75} aria-hidden />
      </button>
    </div>
  )
}
