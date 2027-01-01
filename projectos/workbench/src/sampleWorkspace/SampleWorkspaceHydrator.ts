import type { ProjectOSApi } from '@contracts/api'
import { useAgentFlowSampleStore } from '../components/AgentFlow/sample/agentFlowSampleStore'
import { useBrowserHtmlDocSampleStore } from '../components/Browser/sample/browserHtmlDocSampleStore'
import { useDiagramGraphSampleStore } from '../components/DiagramGraph/sample/diagramGraphSampleStore'
import { useGithubGraphSampleStore } from '../components/GithubGraph/sample/githubGraphSampleStore'
import { computeDiffFileStats } from '../components/PendingChangesDrawer/diffFileStats'
import { useReminderGraphSampleStore } from '../components/ReminderGraph/sample/reminderGraphSampleStore'
import { restoreReminderGraphSampleSession } from '../components/ReminderGraph/sample/reminderGraphSampleSession'
import { useSessionGraphSampleStore } from '../components/SessionGraph/sample/sessionGraphSampleStore'
import { useChatSessionStore } from '../state/chatSessionStore'
import { useNotificationCenterStore } from '../state/notificationCenterStore'
import { useWorkbenchStore } from '../state/workbenchStore'
import { detectUiSampleManifest } from './detectUiSampleManifest'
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
import type { UiSampleManifest } from './types'

interface HydrationSnapshot {
  manifest: UiSampleManifest
  populatedViews: StageRadialSampleViewId[]
  injectedMarketplace: boolean
  injectedDiff: boolean
}

let hydration: HydrationSnapshot | null = null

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
 * Does not force center-tab / overlay focus — leaves the user on Function Map after open.
 */
export async function activateSampleWorkspaceHydration(options: {
  projectId: string
  client: Pick<ProjectOSApi, 'getFileContent'>
  manifest?: UiSampleManifest
}): Promise<boolean> {
  const manifest =
    options.manifest ?? (await detectUiSampleManifest(options.client, options.projectId))
  if (!manifest?.hydrateAllModules) {
    await teardownSampleWorkspaceHydration()
    return false
  }

  if (isSampleWorkspaceHydrationActive()) {
    await teardownSampleWorkspaceHydration()
  }

  setSampleWorkspaceHydrationActive(true)

  await useSessionGraphSampleStore.getState().enable('overview')
  useDiagramGraphSampleStore.getState().enable('gallery', { linkSessions: true })
  useGithubGraphSampleStore.getState().enable('partition')
  useBrowserHtmlDocSampleStore.getState().enable('gallery')
  // Keep Browser docs hydrated without stealing the active center tab on project open.
  useChatSessionStore.getState().setBrowserOverlayOpen(false)
  useAgentFlowSampleStore.getState().enable('agent')
  useReminderGraphSampleStore.getState().enable('day')
  seedSampleWorkspaceNotifications('full_mac_pass')
  injectDiffReviewState()
  injectMarketplaceCatalogs()

  hydration = {
    manifest,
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
 * Detect marker → activate; otherwise tear down.
 * Safe to call on every workspace open / switch (including normal projects).
 */
export async function syncSampleWorkspaceHydration(options: {
  projectId: string
  client: Pick<ProjectOSApi, 'getFileContent'>
}): Promise<boolean> {
  const manifest = await detectUiSampleManifest(options.client, options.projectId)
  if (!manifest?.hydrateAllModules) {
    await teardownSampleWorkspaceHydration()
    return false
  }
  return activateSampleWorkspaceHydration({
    projectId: options.projectId,
    client: options.client,
    manifest,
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

  return {
    'function-map': true,
    code: true,
    'diff-review': Boolean(wb.generatedDiff && wb.generatedDiff.files.length > 0 && wb.diffReady),
    sessions: useSessionGraphSampleStore.getState().enabled,
    organization: true,
    'diagram-graph': useDiagramGraphSampleStore.getState().enabled,
    'github-graph': useGithubGraphSampleStore.getState().enabled,
    'spatial-captures': true,
    notifications: useNotificationCenterStore.getState().items.length > 0,
    'reminder-graph': useReminderGraphSampleStore.getState().enabled,
    'agent-timeline': agent.enabled && Boolean(agent.snapshot),
    'agent-pool': agent.enabled && poolHistoryCount > 0,
    browser: useBrowserHtmlDocSampleStore.getState().enabled,
    marketplace: Boolean(wb.agentCatalogView || wb.skillCatalogView || wb.mcpCatalogView),
    settings: true,
  }
}
