import { useCallback, useEffect, useRef, useState } from 'react'
import {
  Building2,
  CalendarClock,
  Code2,
  GitBranch,
  Globe,
  Map,
  Network,
  Package,
  Scan,
  Workflow,
} from 'lucide-react'
import GithubIcon from '../components/ui/GithubIcon'
import { isDesktopApp } from '../data/clientMode'
import { useI18n } from '../i18n'
import { useChatSessionStore } from '../state/chatSessionStore'
import { useNotificationCenterStore } from '../state/notificationCenterStore'
import {
  countUnreadNotifications,
  openReminderNotifications,
} from '../notifications/openReminderNotifications'
import { selectDiffReviewAttention } from '../state/pendingChangesDrawer'
import { useWorkbenchStore } from '../state/workbenchStore'
import Button from '../components/ui/Button'
import {
  isStageRailOverlayArmed,
  STAGE_MANAGER_COLLAPSE_DELAY_MS,
} from './stageManagerHover'
import styles from './WorkbenchStageRail.module.css'

/**
 * Stage Manager–style horizontal rail under the top chrome.
 * Left: center-tab view switches. Right: graph / overlay toggles.
 */
export default function WorkbenchStageRail() {
  const { ts } = useI18n()
  const [hovering, setHovering] = useState(false)
  const hideTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const centerTab = useWorkbenchStore((s) => s.centerTab)
  const setCenterTab = useWorkbenchStore((s) => s.setCenterTab)
  const diffReviewAttention = useWorkbenchStore(selectDiffReviewAttention)
  const flowStatus = useWorkbenchStore((s) => s.flowStatus)
  const refineLoading = useWorkbenchStore((s) => s.refineLoading)

  const browserOverlayOpen = useChatSessionStore((s) => s.browserOverlayOpen)
  const githubGraphOpen = useChatSessionStore((s) => s.githubGraphOpen)
  const diagramGraphOpen = useChatSessionStore((s) => s.diagramGraphOpen)
  const reminderGraphOpen = useChatSessionStore((s) => s.reminderGraphOpen)
  const marketplaceOpen = useChatSessionStore((s) => s.marketplaceOpen)
  const agentFlowOpen = useChatSessionStore((s) => s.agentFlowOpen)
  const spatialCaptureOpen = useChatSessionStore((s) => s.spatialCaptureOpen)
  const settingsOpen = useWorkbenchStore((s) => s.settingsOpen)
  const overlayArmed = isStageRailOverlayArmed({
    browserOverlayOpen,
    githubGraphOpen,
    diagramGraphOpen,
    reminderGraphOpen,
    marketplaceOpen,
    agentFlowOpen,
    spatialCaptureOpen,
    settingsOpen,
    sessionsTabActive: centerTab === 'sessions',
  })
  const toggleBrowserOverlay = useChatSessionStore((s) => s.toggleBrowserOverlay)
  const toggleGithubGraph = useChatSessionStore((s) => s.toggleGithubGraph)
  const toggleDiagramGraph = useChatSessionStore((s) => s.toggleDiagramGraph)
  const toggleReminderGraph = useChatSessionStore((s) => s.toggleReminderGraph)
  const unreadNotifications = useNotificationCenterStore((s) =>
    countUnreadNotifications(s.items),
  )
  const reminderLabel =
    unreadNotifications > 0
      ? `${ts('chat.reminderGraph.title')} — ${ts('notificationCenter.unreadEntry', {
          count: unreadNotifications,
        })}`
      : ts('chat.reminderGraph.title')
  const toggleMarketplace = useChatSessionStore((s) => s.toggleMarketplace)
  const toggleAgentFlow = useChatSessionStore((s) => s.toggleAgentFlow)

  const agentFlowLive = !agentFlowOpen && (flowStatus === 'running' || refineLoading)
  // Hover / focus only — open overlays keep their pressed button state, but must
  // not pin the stage rail open (users expect Stage Manager–style tuck-away).
  const revealed = hovering

  const clearHideTimer = useCallback(() => {
    if (hideTimerRef.current) {
      clearTimeout(hideTimerRef.current)
      hideTimerRef.current = null
    }
  }, [])

  const revealStage = useCallback(() => {
    clearHideTimer()
    setHovering(true)
  }, [clearHideTimer])

  const scheduleCollapse = useCallback(() => {
    clearHideTimer()
    hideTimerRef.current = setTimeout(() => {
      hideTimerRef.current = null
      setHovering(false)
    }, STAGE_MANAGER_COLLAPSE_DELAY_MS)
  }, [clearHideTimer])

  useEffect(() => () => clearHideTimer(), [clearHideTimer])

  return (
    <div
      className={`${styles.host}${revealed ? ` ${styles.revealed}` : ''}${
        overlayArmed ? ` ${styles.overlayArmed}` : ''
      }`}
      data-workbench-stage-rail=""
      data-revealed={revealed ? 'true' : 'false'}
      data-overlay-armed={overlayArmed ? 'true' : 'false'}
    >
      <div
        className={styles.reach}
        data-workbench-stage-rail-reach=""
        aria-hidden
        onPointerEnter={revealStage}
        onPointerLeave={scheduleCollapse}
      />
      <div
        className={styles.float}
        onPointerEnter={revealStage}
        onPointerLeave={scheduleCollapse}
        onFocusCapture={revealStage}
        onBlurCapture={(event) => {
          const next = event.relatedTarget
          if (next instanceof Node && event.currentTarget.contains(next)) return
          scheduleCollapse()
        }}
      >
        <span
          className={`${styles.peep}${unreadNotifications > 0 ? ` ${styles.peepUnread}` : ''}`}
          aria-hidden
        />
        <div
          className={styles.stack}
          role="toolbar"
          aria-label={ts('topBar.stageRail.label')}
        >
          <div className={styles.group} role="group" aria-label={ts('topBar.stageRail.views')}>
            <Button
              type="button"
              variant="ghost"
              size="sm"
              className={centerTab === 'function-map' ? styles.pressed : undefined}
              aria-label={ts('centerTabs.functionMap')}
              aria-pressed={centerTab === 'function-map'}
              title={ts('centerTabs.functionMap')}
              onClick={() => setCenterTab('function-map')}
            >
              <Map size={16} aria-hidden />
            </Button>
            <Button
              type="button"
              variant="ghost"
              size="sm"
              className={centerTab === 'spatial-captures' ? styles.pressed : undefined}
              aria-label={ts('centerTabs.spatialCaptures')}
              aria-pressed={centerTab === 'spatial-captures'}
              title={ts('centerTabs.spatialCaptures')}
              onClick={() => setCenterTab('spatial-captures')}
            >
              <Scan size={16} aria-hidden />
            </Button>
            <Button
              type="button"
              variant="ghost"
              size="sm"
              className={`${styles.codeBtn} ${centerTab === 'code' ? styles.pressed : ''}`}
              aria-label={ts('centerTabs.codeDiff')}
              aria-pressed={centerTab === 'code'}
              title={ts('centerTabs.codeDiff')}
              onClick={() => setCenterTab('code')}
            >
              <Code2 size={16} aria-hidden />
              {diffReviewAttention ? <span className={styles.liveDot} aria-hidden /> : null}
            </Button>
            <Button
              type="button"
              variant="ghost"
              size="sm"
              className={centerTab === 'organization' ? styles.pressed : undefined}
              aria-label={ts('centerTabs.organization')}
              aria-pressed={centerTab === 'organization'}
              title={ts('centerTabs.organization')}
              onClick={() => setCenterTab('organization')}
            >
              <Building2 size={16} aria-hidden />
            </Button>
            <Button
              type="button"
              variant="ghost"
              size="sm"
              className={centerTab === 'sessions' ? styles.pressed : undefined}
              aria-label={ts('centerTabs.sessions')}
              aria-pressed={centerTab === 'sessions'}
              title={ts('centerTabs.sessions')}
              onClick={() => setCenterTab('sessions')}
            >
              <GitBranch size={16} aria-hidden />
            </Button>
          </div>

          <span className={styles.separator} role="separator" aria-orientation="vertical">
            |
          </span>

          <div className={styles.group} role="group" aria-label={ts('topBar.stageRail.graphs')}>
            {isDesktopApp() ? (
              <Button
                type="button"
                variant="ghost"
                size="sm"
                data-chat-tool="browser"
                className={browserOverlayOpen ? styles.pressed : undefined}
                aria-label={ts('centerTabs.browser')}
                aria-pressed={browserOverlayOpen}
                title={ts('centerTabs.browser')}
                onClick={toggleBrowserOverlay}
              >
                <Globe size={16} aria-hidden />
              </Button>
            ) : null}
            <Button
              type="button"
              variant="ghost"
              size="sm"
              data-chat-tool="diagram-graph"
              className={diagramGraphOpen ? styles.pressed : undefined}
              aria-label={ts('chat.diagramGraph.title')}
              aria-pressed={diagramGraphOpen}
              title={ts('chat.diagramGraph.title')}
              onClick={toggleDiagramGraph}
            >
              <Network size={16} aria-hidden />
            </Button>
            <Button
              type="button"
              variant="ghost"
              size="sm"
              data-chat-tool="reminder-graph"
              className={`${styles.reminderButton} ${reminderGraphOpen ? styles.pressed : ''}`}
              aria-label={ts('chat.reminderGraph.title')}
              aria-description={
                unreadNotifications > 0
                  ? ts('notificationCenter.unreadEntry', { count: unreadNotifications })
                  : undefined
              }
              aria-pressed={reminderGraphOpen}
              title={reminderLabel}
              onClick={() => {
                if (!reminderGraphOpen && unreadNotifications > 0) {
                  void openReminderNotifications()
                } else {
                  toggleReminderGraph()
                }
              }}
            >
              <CalendarClock size={16} aria-hidden />
              {unreadNotifications > 0 ? (
                <span className={styles.unreadBadge} aria-hidden>
                  {unreadNotifications > 99 ? '99+' : unreadNotifications}
                </span>
              ) : null}
            </Button>
            <Button
              type="button"
              variant="ghost"
              size="sm"
              data-chat-tool="github-graph"
              className={githubGraphOpen ? styles.pressed : undefined}
              aria-label={ts('chat.githubGraph.title')}
              aria-pressed={githubGraphOpen}
              title={ts('chat.githubGraph.title')}
              onClick={toggleGithubGraph}
            >
              <GithubIcon size={16} aria-hidden />
            </Button>
            <Button
              type="button"
              variant="ghost"
              size="sm"
              data-chat-tool="marketplace"
              className={marketplaceOpen ? styles.pressed : undefined}
              aria-label={ts('chat.marketplace.title')}
              aria-pressed={marketplaceOpen}
              title={ts('chat.marketplace.title')}
              onClick={toggleMarketplace}
            >
              <Package size={16} aria-hidden />
            </Button>
            <Button
              type="button"
              variant="ghost"
              size="sm"
              className={`${styles.agentFlowButton} ${agentFlowOpen ? styles.pressed : ''}`}
              aria-label={ts('agentFlow.title')}
              aria-pressed={agentFlowOpen}
              title={ts('agentFlow.title')}
              onClick={toggleAgentFlow}
            >
              <Workflow size={16} aria-hidden />
              {agentFlowLive ? <span className={styles.liveDot} aria-hidden /> : null}
            </Button>
          </div>
        </div>
      </div>
    </div>
  )
}
