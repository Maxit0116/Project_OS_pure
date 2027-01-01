import { useAgentFlowSampleStore } from '../components/AgentFlow/sample/agentFlowSampleStore'
import { useBrowserHtmlDocSampleStore } from '../components/Browser/sample/browserHtmlDocSampleStore'
import {
  hasOpenEditorFiles,
  openFileInEditorLayout,
} from '../components/CodeEditor/editorPaneHelpers'
import { useDiagramGraphSampleStore } from '../components/DiagramGraph/sample/diagramGraphSampleStore'
import { useGithubGraphSampleStore } from '../components/GithubGraph/sample/githubGraphSampleStore'
import { computeDiffFileStats } from '../components/PendingChangesDrawer/diffFileStats'
import { useReminderGraphSampleStore } from '../components/ReminderGraph/sample/reminderGraphSampleStore'
import { restoreReminderGraphSampleSession } from '../components/ReminderGraph/sample/reminderGraphSampleSession'
import { useSessionGraphSampleStore } from '../components/SessionGraph/sample/sessionGraphSampleStore'
import { useChatSessionStore } from '../state/chatSessionStore'
import { useNotificationCenterStore } from '../state/notificationCenterStore'
import { useWorkbenchStore } from '../state/workbenchStore'
import { readCommittedSampleViewSignals } from './committedSampleViewSignals'
import { sampleMarketplaceCatalogFixtures } from './marketplaceCatalogFixtures'
import {
  clearSampleWorkspaceNotifications,
  seedSampleWorkspaceNotifications,
} from './notificationFixtures'
import { SAMPLE_ATLAS_DIFF, SAMPLE_DIFF_RUN_ID } from './sampleDiffFixture'
import {
  isSampleWorkspaceHydrationActive,
  setSampleWorkspaceHydrationActive,
} from './sampleWorkspaceActive'
import {
  STAGE_RADIAL_SAMPLE_VIEW_IDS,
  type StageRadialSampleViewId,
} from './stageRadialSampleViews'
import { SAMPLE_UI_WORKBENCH_ID, type UiSampleManifest } from './types'

interface HydrationSnapshot {
  manifest: UiSampleManifest
  populatedViews: StageRadialSampleViewId[]
  injectedMarketplace: boolean
  injectedDiff: boolean
}

interface WorkbenchViewSnapshot {
  centerTab: ReturnType<typeof useWorkbenchStore.getState>['centerTab']
  leftPanelOpen: boolean
  rightPanelOpen: boolean
  rightPanelTab: ReturnType<typeof useWorkbenchStore.getState>['rightPanelTab']
  activeSessionId: string | null
  browserOverlayOpen: boolean
  diagramGraphOpen: boolean
  reminderGraphOpen: boolean
}

let hydration: HydrationSnapshot | null = null

const DEFAULT_MANIFEST: UiSampleManifest = {
  version: 1,
  id: SAMPLE_UI_WORKBENCH_ID,
  name: 'Atlas Commerce UI Showcase',
  hydrateAllModules: true,
}

function captureWorkbenchView(): WorkbenchViewSnapshot {
  const wb = useWorkbenchStore.getState()
  const chat = useChatSessionStore.getState()
  return {
    centerTab: wb.centerTab,
    leftPanelOpen: wb.leftPanelOpen,
    rightPanelOpen: wb.rightPanelOpen,
    rightPanelTab: wb.rightPanelTab,
    activeSessionId: chat.activeSessionId,
    browserOverlayOpen: chat.browserOverlayOpen,
    diagramGraphOpen: chat.diagramGraphOpen,
    reminderGraphOpen: chat.reminderGraphOpen,
  }
}

async function restoreWorkbenchView(snapshot: WorkbenchViewSnapshot): Promise<void> {
  useWorkbenchStore.setState({
    centerTab: snapshot.centerTab,
    leftPanelOpen: snapshot.leftPanelOpen,
    rightPanelOpen: snapshot.rightPanelOpen,
    rightPanelTab: snapshot.rightPanelTab,
  })
  const chat = useChatSessionStore.getState()
  chat.setBrowserOverlayOpen(snapshot.browserOverlayOpen)
  chat.setDiagramGraphOpen(snapshot.diagramGraphOpen)
  chat.setReminderGraphOpen(snapshot.reminderGraphOpen)
  if (snapshot.activeSessionId && chat.activeSessionId !== snapshot.activeSessionId) {
    try {
      await chat.switchSession(snapshot.activeSessionId)
    } catch (error) {
      console.error('[sample-workspace] could not restore active chat session', error)
    }
  }
}

function injectDiffReviewState(): void {
  useWorkbenchStore.setState({
    generatedDiff: SAMPLE_ATLAS_DIFF,
    diffReady: true,
    activeRunId: SAMPLE_DIFF_RUN_ID,
    diffFileStats: computeDiffFileStats(SAMPLE_ATLAS_DIFF.files),
  })
}

function clearInjectedDiffReviewState(): void {
  const state = useWorkbenchStore.getState()
  if (state.activeRunId !== SAMPLE_DIFF_RUN_ID && state.generatedDiff?.runId !== SAMPLE_DIFF_RUN_ID) {
    return
  }
  useWorkbenchStore.setState({
    generatedDiff: null,
    diffReady: false,
    activeRunId: null,
    diffFileStats: [],
  })
}

function injectMarketplaceCatalogs(): void {
  useWorkbenchStore.setState({
    mcpCatalogView: sampleMarketplaceCatalogFixtures.mcp,
    skillCatalogView: sampleMarketplaceCatalogFixtures.skills,
    rulesCatalogView: sampleMarketplaceCatalogFixtures.rules,
    agentCatalogView: sampleMarketplaceCatalogFixtures.agents,
    workflowCatalogView: sampleMarketplaceCatalogFixtures.workflows,
    stencilCatalogView: sampleMarketplaceCatalogFixtures.stencils,
    marketplaceCatalogStatus: 'ready',
  })
}

/** Representative Atlas source file pre-opened so Code is never an EmptyState. */
export const SAMPLE_EDITOR_FILE_PATH = 'src/checkout/CheckoutForm.tsx'

/**
 * Pre-open a sample source file in the editor panes without changing centerTab
 * (Function Map / radial focus must stay where the user left it).
 */
async function injectSampleEditorFile(): Promise<void> {
  const wb = useWorkbenchStore.getState()
  if (hasOpenEditorFiles(wb.editorPanes)) return
  const { client, project } = wb
  if (!client || !project) return

  let content = ''
  try {
    content = await client.getFileContent(project.projectId, SAMPLE_EDITOR_FILE_PATH)
  } catch {
    // Best-effort: Code still has disk-backed signals via committed fixtures.
    return
  }

  const layout = openFileInEditorLayout(
    {
      editorPanes: wb.editorPanes,
      editorSplitDirection: wb.editorSplitDirection,
      focusedEditorPaneId: wb.focusedEditorPaneId,
    },
    SAMPLE_EDITOR_FILE_PATH,
  )

  useWorkbenchStore.setState({
    ...layout,
    selectedFilePath: SAMPLE_EDITOR_FILE_PATH,
    editorBuffers: { ...wb.editorBuffers, [SAMPLE_EDITOR_FILE_PATH]: content },
    editorSavedBuffers: {
      ...wb.editorSavedBuffers,
      [SAMPLE_EDITOR_FILE_PATH]: content,
    },
  })
}

function clearInjectedMarketplaceCatalogs(): void {
  useWorkbenchStore.setState({
    mcpCatalogView: null,
    skillCatalogView: null,
    rulesCatalogView: null,
    agentCatalogView: null,
    workflowCatalogView: null,
    stencilCatalogView: null,
    marketplaceCatalogStatus: 'idle',
  })
}

/**
 * Enable every sample module store so Stage Radial actions open rich UI immediately.
 * Populates stores without changing center tab / overlays / active chat session.
 */
export async function activateSampleWorkspaceHydration(options: {
  projectId: string
  uiSampleWorkspace?: boolean
  manifest?: UiSampleManifest
}): Promise<boolean> {
  const active = options.uiSampleWorkspace === true
  if (!active) {
    await teardownSampleWorkspaceHydration()
    return false
  }

  if (isSampleWorkspaceHydrationActive()) {
    await teardownSampleWorkspaceHydration()
  }

  const viewBefore = captureWorkbenchView()
  setSampleWorkspaceHydrationActive(true)

  await useSessionGraphSampleStore.getState().enable('overview', {
    preserveWorkbenchView: true,
  })
  useDiagramGraphSampleStore.getState().enable('gallery', {
    linkSessions: true,
    openOverlay: false,
  })
  useGithubGraphSampleStore.getState().enable('partition')
  useBrowserHtmlDocSampleStore.getState().enable('gallery', { openOverlay: false })
  useAgentFlowSampleStore.getState().enable('agent')
  useReminderGraphSampleStore.getState().enable('day')
  seedSampleWorkspaceNotifications('full_mac_pass')
  injectDiffReviewState()
  injectMarketplaceCatalogs()
  await injectSampleEditorFile()

  await restoreWorkbenchView(viewBefore)

  hydration = {
    manifest: options.manifest ?? DEFAULT_MANIFEST,
    populatedViews: [...STAGE_RADIAL_SAMPLE_VIEW_IDS],
    injectedMarketplace: true,
    injectedDiff: true,
  }
  return true
}

export async function teardownSampleWorkspaceHydration(): Promise<void> {
  if (!isSampleWorkspaceHydrationActive() && !hydration) return

  clearSampleWorkspaceNotifications()
  restoreReminderGraphSampleSession()
  useDiagramGraphSampleStore.getState().disable()
  useGithubGraphSampleStore.getState().disable()
  useBrowserHtmlDocSampleStore.getState().disable()
  useAgentFlowSampleStore.getState().disable()
  useReminderGraphSampleStore.getState().disable()
  await useSessionGraphSampleStore.getState().disable()

  if (hydration?.injectedDiff) clearInjectedDiffReviewState()
  if (hydration?.injectedMarketplace) clearInjectedMarketplaceCatalogs()

  hydration = null
  setSampleWorkspaceHydrationActive(false)
}

/**
 * Activate when openWorkspace reported uiSampleWorkspace; otherwise tear down.
 * Safe to call on every workspace open / switch (including normal projects).
 */
export async function syncSampleWorkspaceHydration(options: {
  projectId: string
  uiSampleWorkspace?: boolean
}): Promise<boolean> {
  if (options.uiSampleWorkspace !== true) {
    await teardownSampleWorkspaceHydration()
    return false
  }
  return activateSampleWorkspaceHydration({
    projectId: options.projectId,
    uiSampleWorkspace: true,
  })
}

export function getSampleWorkspaceHydrationStatus(): {
  active: boolean
  manifest: UiSampleManifest | null
  populatedViews: StageRadialSampleViewId[]
} {
  return {
    active: isSampleWorkspaceHydrationActive(),
    manifest: hydration?.manifest ?? null,
    populatedViews: hydration?.populatedViews ?? [],
  }
}

/** Test helper: assert non-empty signals for every Stage Radial sample view. */
export function assertSampleViewsPopulated(): Record<StageRadialSampleViewId, boolean> {
  const wb = useWorkbenchStore.getState()
  const agent = useAgentFlowSampleStore.getState()
  const poolHistoryCount = Object.keys(agent.snapshot.poolBaseHistory).length
  const committed = readCommittedSampleViewSignals()

  return {
    'function-map': committed['function-map'],
    code: committed.code,
    'diff-review': Boolean(wb.generatedDiff && wb.generatedDiff.files.length > 0 && wb.diffReady),
    sessions: useSessionGraphSampleStore.getState().enabled,
    organization: committed.organization,
    'diagram-graph': useDiagramGraphSampleStore.getState().enabled,
    'github-graph': useGithubGraphSampleStore.getState().enabled,
    'spatial-captures': committed['spatial-captures'],
    notifications: useNotificationCenterStore.getState().items.length > 0,
    'reminder-graph': useReminderGraphSampleStore.getState().enabled,
    'agent-timeline': agent.enabled && Boolean(agent.snapshot),
    'agent-pool': agent.enabled && poolHistoryCount > 0,
    browser: useBrowserHtmlDocSampleStore.getState().enabled,
    marketplace: Boolean(wb.agentCatalogView || wb.skillCatalogView || wb.mcpCatalogView),
    settings: committed.settings,
  }
}
