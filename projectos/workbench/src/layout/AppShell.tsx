import { useEffect, useState, type CSSProperties } from 'react'
import { useWorkbenchStore } from '../state/workbenchStore'
import { usePanelPresence } from '../hooks/usePanelPresence'
import ThreeZoneLayout from './ThreeZoneLayout'
import WorkbenchTopBar from './WorkbenchTopBar'
import WorkbenchStageRail from './WorkbenchStageRail'
import DesktopTitleBar from './DesktopTitleBar'
import WelcomeScreen from '../components/WelcomeScreen'
import WorkbenchErrorDialog from '../components/ui/WorkbenchErrorDialog'
import NotificationHost from '../components/NotificationStack/NotificationHost'
import CommandPalette from '../components/CommandPalette/CommandPalette'
import MainPromptHost from '../components/MainPrompt/MainPromptHost'
import VoiceAssistantHost from '../components/VoiceAssistant/VoiceAssistantHost'
import AppMenuBridge from '../appMenu/AppMenuBridge'
import SettingsPanel from '../components/Settings/SettingsPanel'
import BottomDockPanel from '../components/BottomDock/BottomDockPanel'
import { useBottomDockStore } from '../state/bottomDockStore'
import { useTerminalShortcuts } from '../components/Terminal/useTerminalShortcuts'
import { useEditorShortcuts } from '../components/CodeEditor/useEditorShortcuts'
import { useKeepAwakeSync } from '../hooks/useKeepAwakeSync'
import { useChatBoardDigestScheduler } from '../hooks/useChatBoardDigestScheduler'
import { useReminderDigestScheduler } from '../hooks/useReminderDigestScheduler'
import WorkbenchSidePanels from './WorkbenchSidePanels'
import BrowserOverlay from '../components/Browser/BrowserOverlay'
import DiagramGraphOverlay from '../components/DiagramGraph/DiagramGraphOverlay'
import ReminderGraphOverlay from '../components/ReminderGraph/ReminderGraphOverlay'
import GithubGraphOverlay from '../components/GithubGraph/GithubGraphOverlay'
import MarketplaceOverlay from '../components/Marketplace/MarketplaceOverlay'
import AgentFlowOverlay from '../components/AgentFlow/AgentFlowOverlay'
import SpatialCaptureOverlay from '../components/SpatialCaptures/SpatialCaptureOverlay'
import { CaptureFolderDnDProvider } from '../components/SpatialCaptures/CaptureFolderDnDContext'
import ChatHistoryDrawer from '../components/ChatHistory/ChatHistoryDrawer'
import { useChatSessionStore } from '../state/chatSessionStore'
import EdgeRails from './EdgeRails'
import { FunctionMapBleedRoot } from '../components/FunctionMap/FunctionMapBleedLayer'
import { preloadLocalWhisper } from '../components/ChatPanel/voice/localWhisperTranscribe'
import { preloadMonacoEditor } from '../components/CodeEditor/preloadMonacoEditor'
import {
  applyGithubCardHostBridgeEvent,
  type GithubCardHostBridgeEvent,
} from '../components/SpatialComposeHub/composerRepoOpsHost'
import styles from './AppShell.module.css'

const PANEL_EXIT_MS = 200
const TERMINAL_EXIT_MS = 200

export default function AppShell() {
  const phase = useWorkbenchStore((s) => s.phase)
  const error = useWorkbenchStore((s) => s.error)
  const loadingMessage = useWorkbenchStore((s) => s.loadingMessage)
  const graph = useWorkbenchStore((s) => s.graph)
  const centerTab = useWorkbenchStore((s) => s.centerTab)
  const openWorkspace = useWorkbenchStore((s) => s.openWorkspace)
  const dismissError = useWorkbenchStore((s) => s.dismissError)
  const setSettingsOpen = useWorkbenchStore((s) => s.setSettingsOpen)
  const bottomDockOpen = useBottomDockStore((s) => s.open)
  const historyOpen = useChatSessionStore((s) => s.historyOpen)
  const setHistoryOpen = useChatSessionStore((s) => s.setHistoryOpen)
  const leftPanelOpen = useWorkbenchStore((s) => s.leftPanelOpen)
  const rightPanelOpen = useWorkbenchStore((s) => s.rightPanelOpen)
  const leftPanelWidth = useWorkbenchStore((s) => s.leftPanelWidth)
  const rightPanelWidth = useWorkbenchStore((s) => s.rightPanelWidth)
  const terminalHeight = useWorkbenchStore((s) => s.terminalHeight)
  const panelResizing = useWorkbenchStore((s) => s.panelResizing)
  const reclampPanelLayout = useWorkbenchStore((s) => s.reclampPanelLayout)

  const leftPresence = usePanelPresence(leftPanelOpen, PANEL_EXIT_MS)
  const rightPresence = usePanelPresence(rightPanelOpen, PANEL_EXIT_MS)
  const bottomDockPresence = usePanelPresence(bottomDockOpen, TERMINAL_EXIT_MS)

  useTerminalShortcuts()
  useEditorShortcuts()
  useKeepAwakeSync()
  // Digest schedulers idle-defer their first tick so they never contend with map interaction.
  useReminderDigestScheduler({ idleDeferMs: 1_200 })
  useChatBoardDigestScheduler({ idleDeferMs: 1_600 })

  useEffect(() => {
    if (phase !== 'ready') return
    let cancelled = false
    let handle: { cancel: () => void } | null = null
    void import('../utils/idleSchedule').then(({ scheduleStaggeredIdleTasks }) => {
      if (cancelled) return
      handle = scheduleStaggeredIdleTasks(
        [() => preloadMonacoEditor(), () => preloadLocalWhisper()],
        { gapMs: 220, timeoutMs: 3_000 },
      )
    })
    return () => {
      cancelled = true
      handle?.cancel()
    }
  }, [phase])

  // Overlay GitHub card → Workbench toast / Ask Agent / open Graph.
  useEffect(() => {
    const bridge = window.projectOS?.spatialPin
    if (!bridge?.onGithubCardHost) return
    const disposable = bridge.onGithubCardHost((payload) => {
      applyGithubCardHostBridgeEvent(payload as GithubCardHostBridgeEvent)
    })
    return () => disposable.dispose()
  }, [])

  const [narrow, setNarrow] = useState(false)

  useEffect(() => {
    const check = () => setNarrow(window.innerWidth < 1280)
    check()
    window.addEventListener('resize', check)
    return () => window.removeEventListener('resize', check)
  }, [])

  useEffect(() => {
    const onResize = () => reclampPanelLayout()
    window.addEventListener('resize', onResize)
    return () => window.removeEventListener('resize', onResize)
  }, [reclampPanelLayout])

  const workbenchBodyStyle = {
    '--workbench-left-panel-width': `${leftPanelWidth}px`,
    '--workbench-right-panel-width': `${rightPanelWidth}px`,
    '--terminal-dock-height': `${terminalHeight}px`,
  } as CSSProperties

  const mapBleedActive = centerTab === 'function-map' && !!graph && graph.nodes.length > 0
  const centerSideInset =
    centerTab === 'function-map' ||
    centerTab === 'spatial-captures' ||
    centerTab === 'code' ||
    centerTab === 'organization' ||
    centerTab === 'sessions'

  const workbenchBodyClassName = [
    styles.workbenchBody,
    panelResizing ? styles.workbenchBodyResizing : '',
    centerSideInset ? styles.workbenchBodyCenterSideInset : '',
    centerSideInset && leftPanelOpen ? styles.workbenchBodyLeftOpen : '',
    centerSideInset && rightPanelOpen ? styles.workbenchBodyRightOpen : '',
  ]
    .filter(Boolean)
    .join(' ')

  if (phase === 'idle' || phase === 'loading' || phase === 'error') {
    return (
      <div className={styles.shell}>
        <DesktopTitleBar variant="welcome" />
        <div
          className={styles.welcomeHost}
          data-prompt-surface={phase === 'loading' ? 'loading' : 'welcome'}
        >
          <WelcomeScreen
            loading={phase === 'loading'}
            loadingMessage={loadingMessage}
            error={error}
            onOpenWorkspace={(path) => void openWorkspace(path)}
          />
        </div>
        <NotificationHost showStack={false} />
        <CommandPalette />
        <MainPromptHost />
        <VoiceAssistantHost />
        <AppMenuBridge />
      </div>
    )
  }

  return (
    <FunctionMapBleedRoot>
      <div
        className={`${styles.shell} ${mapBleedActive ? styles.shellChromeBleed : ''} ${mapBleedActive ? styles.shellMapPassThrough : ''}`}
      >
        <DesktopTitleBar variant="workbench" onOpenSettings={() => setSettingsOpen(true)} />
        <WorkbenchTopBar onOpenSettings={() => setSettingsOpen(true)} />
        <WorkbenchStageRail />

        {error ? <WorkbenchErrorDialog message={error} onDismiss={dismissError} /> : null}

        <div className={workbenchBodyClassName} style={workbenchBodyStyle}>
          <CaptureFolderDnDProvider>
            <main className={styles.main}>
              <ThreeZoneLayout
                narrow={narrow}
                canvasBleed={mapBleedActive}
                graphBleed={mapBleedActive}
                mapBleed={mapBleedActive}
                bottomDockOpen={bottomDockOpen}
              />
            </main>

            <BrowserOverlay />
            <DiagramGraphOverlay />
            <ReminderGraphOverlay />
            <GithubGraphOverlay />
            <MarketplaceOverlay />
            <AgentFlowOverlay />
            <SpatialCaptureOverlay />
            <SettingsPanel />
            <ChatHistoryDrawer open={historyOpen} onClose={() => setHistoryOpen(false)} />
            <EdgeRails
              leftMounted={leftPresence.mounted}
              rightMounted={rightPresence.mounted}
              terminalDocked={bottomDockOpen}
            />
            <WorkbenchSidePanels
              left={leftPresence}
              right={rightPresence}
              bottomDockOpen={bottomDockOpen}
              centerSideInset={centerSideInset}
            />
            <BottomDockPanel centerSideInset={centerSideInset} presence={bottomDockPresence} />
          </CaptureFolderDnDProvider>
        </div>

        <NotificationHost />
        <CommandPalette />
        <MainPromptHost />
        <VoiceAssistantHost />
        <AppMenuBridge />
      </div>
    </FunctionMapBleedRoot>
  )
}
