import { beforeEach, describe, expect, it } from 'vitest'
import { useAgentFlowSampleStore } from '../components/AgentFlow/sample/agentFlowSampleStore'
import { useBrowserHtmlDocSampleStore } from '../components/Browser/sample/browserHtmlDocSampleStore'
import { useDiagramGraphSampleStore } from '../components/DiagramGraph/sample/diagramGraphSampleStore'
import { useGithubGraphSampleStore } from '../components/GithubGraph/sample/githubGraphSampleStore'
import { useReminderGraphSampleStore } from '../components/ReminderGraph/sample/reminderGraphSampleStore'
import { useSessionGraphSampleStore } from '../components/SessionGraph/sample/sessionGraphSampleStore'
import { useChatSessionStore } from '../state/chatSessionStore'
import { useNotificationCenterStore } from '../state/notificationCenterStore'
import { useWorkbenchStore } from '../state/workbenchStore'
import { isUiSampleWorkspaceProject } from './detectUiSampleManifest'
import { hasOpenEditorFiles } from '../components/CodeEditor/editorPaneHelpers'
import {
  activateSampleWorkspaceHydration,
  assertSampleViewsPopulated,
  getSampleWorkspaceHydrationStatus,
  SAMPLE_EDITOR_FILE_PATH,
  syncSampleWorkspaceHydration,
  teardownSampleWorkspaceHydration,
} from './SampleWorkspaceHydrator'
import {
  readCommittedSampleViewSignals,
  readCommittedWireframePackFixtures,
} from './committedSampleViewSignals'
import { SAMPLE_DIFF_RUN_ID } from './sampleDiffFixture'
import { isSampleWorkspaceHydrationActive } from './sampleWorkspaceActive'
import { STAGE_RADIAL_SAMPLE_VIEW_IDS } from './stageRadialSampleViews'
import { initialEditorLayout } from '../components/CodeEditor/editorPaneHelpers'

describe('isUiSampleWorkspaceProject', () => {
  it('requires the runtime openWorkspace flag', () => {
    expect(isUiSampleWorkspaceProject({ uiSampleWorkspace: true })).toBe(true)
    expect(isUiSampleWorkspaceProject({ uiSampleWorkspace: false })).toBe(false)
    expect(isUiSampleWorkspaceProject({})).toBe(false)
    expect(isUiSampleWorkspaceProject(null)).toBe(false)
  })
})

describe('SampleWorkspaceHydrator', () => {
  beforeEach(async () => {
    await teardownSampleWorkspaceHydration()
    // Session sample store schedules nested-view init via window.setTimeout.
    if (typeof globalThis.window === 'undefined') {
      Object.defineProperty(globalThis, 'window', {
        configurable: true,
        value: {
          setTimeout: globalThis.setTimeout.bind(globalThis),
          clearTimeout: globalThis.clearTimeout.bind(globalThis),
        },
      })
    }
    useNotificationCenterStore.setState({ items: [], expandedGroups: {} })
    useWorkbenchStore.setState({
      centerTab: 'function-map',
      leftPanelOpen: true,
      rightPanelOpen: false,
      rightPanelTab: 'chat',
      generatedDiff: null,
      diffReady: false,
      activeRunId: null,
      diffFileStats: [],
      mcpCatalogView: null,
      skillCatalogView: null,
      rulesCatalogView: null,
      agentCatalogView: null,
      workflowCatalogView: null,
      stencilCatalogView: null,
      marketplaceCatalogStatus: 'idle',
    })
    useChatSessionStore.setState({
      activeSessionId: 'session_default',
      browserOverlayOpen: false,
      diagramGraphOpen: false,
      reminderGraphOpen: false,
    })
  })

  it('activates only with uiSampleWorkspace and populates all 15 views', async () => {
    const ok = await activateSampleWorkspaceHydration({
      projectId: 'sample-ui-workbench',
      uiSampleWorkspace: true,
    })
    expect(ok).toBe(true)
    expect(isSampleWorkspaceHydrationActive()).toBe(true)
    expect(getSampleWorkspaceHydrationStatus().populatedViews).toEqual([
      ...STAGE_RADIAL_SAMPLE_VIEW_IDS,
    ])

    expect(useSessionGraphSampleStore.getState().enabled).toBe(true)
    expect(useDiagramGraphSampleStore.getState().enabled).toBe(true)
    expect(useGithubGraphSampleStore.getState().enabled).toBe(true)
    expect(useBrowserHtmlDocSampleStore.getState().enabled).toBe(true)
    expect(useAgentFlowSampleStore.getState().enabled).toBe(true)
    expect(useReminderGraphSampleStore.getState().enabled).toBe(true)
    expect(useWorkbenchStore.getState().activeRunId).toBe(SAMPLE_DIFF_RUN_ID)
    expect(useWorkbenchStore.getState().generatedDiff?.files.length).toBeGreaterThan(0)
    expect(useWorkbenchStore.getState().marketplaceCatalogStatus).toBe('ready')
    expect(useNotificationCenterStore.getState().items.length).toBeGreaterThan(0)

    const populated = assertSampleViewsPopulated()
    for (const id of STAGE_RADIAL_SAMPLE_VIEW_IDS) {
      expect(populated[id], id).toBe(true)
    }

    const wireframes = readCommittedWireframePackFixtures()
    expect(wireframes.ok, wireframes.reason).toBe(true)
    expect(readCommittedSampleViewSignals().wireframes).toBe(true)
    expect(wireframes.packs.some((pack) => pack.id === 'wfp_sample_team_board')).toBe(true)
  })

  it('does not steal Function Map, overlays, or the active chat session', async () => {
    useWorkbenchStore.setState({
      centerTab: 'function-map',
      leftPanelOpen: true,
      rightPanelOpen: false,
      rightPanelTab: 'chat',
    })
    useChatSessionStore.setState({
      activeSessionId: 'session_keep',
      browserOverlayOpen: false,
      diagramGraphOpen: false,
      reminderGraphOpen: false,
    })

    await activateSampleWorkspaceHydration({
      projectId: 'sample-ui-workbench',
      uiSampleWorkspace: true,
    })

    expect(useWorkbenchStore.getState().centerTab).toBe('function-map')
    expect(useWorkbenchStore.getState().rightPanelOpen).toBe(false)
    expect(useChatSessionStore.getState().activeSessionId).toBe('session_keep')
    expect(useChatSessionStore.getState().browserOverlayOpen).toBe(false)
    expect(useChatSessionStore.getState().diagramGraphOpen).toBe(false)
    expect(useChatSessionStore.getState().reminderGraphOpen).toBe(false)

    // Sample data is still ready for later Stage Radial opens.
    expect(useSessionGraphSampleStore.getState().enabled).toBe(true)
    expect(useDiagramGraphSampleStore.getState().enabled).toBe(true)
    expect(useBrowserHtmlDocSampleStore.getState().enabled).toBe(true)
  })

  it('pre-opens a sample source file without stealing Function Map focus', async () => {
    const layout = initialEditorLayout()
    const previousClient = useWorkbenchStore.getState().client
    const previousProject = useWorkbenchStore.getState().project
    useWorkbenchStore.setState({
      centerTab: 'function-map',
      leftPanelOpen: true,
      rightPanelOpen: false,
      rightPanelTab: 'chat',
      ...layout,
      editorBuffers: {},
      editorSavedBuffers: {},
      selectedFilePath: null,
      client: {
        getFileContent: async () =>
          'export function CheckoutForm() { return null }\n',
        getSessionWorkspacePrefs: async () => ({}),
        getChatSessionIndex: async () => ({ version: '0.1.0', heads: [], lastActiveId: null }),
      } as never,
      project: {
        projectId: 'sample-ui-workbench',
        uiSampleWorkspace: true,
      } as never,
    })

    try {
      await activateSampleWorkspaceHydration({
        projectId: 'sample-ui-workbench',
        uiSampleWorkspace: true,
      })

      expect(useWorkbenchStore.getState().centerTab).toBe('function-map')
      expect(hasOpenEditorFiles(useWorkbenchStore.getState().editorPanes)).toBe(true)
      expect(useWorkbenchStore.getState().selectedFilePath).toBe(SAMPLE_EDITOR_FILE_PATH)
      expect(useWorkbenchStore.getState().editorBuffers[SAMPLE_EDITOR_FILE_PATH]).toContain(
        'CheckoutForm',
      )
    } finally {
      await teardownSampleWorkspaceHydration()
      useWorkbenchStore.setState({ project: previousProject, client: previousClient })
    }
  })

  it('tears down cleanly so a normal project stays empty of sample state', async () => {
    await activateSampleWorkspaceHydration({
      projectId: 'sample-ui-workbench',
      uiSampleWorkspace: true,
    })
    await teardownSampleWorkspaceHydration()

    expect(isSampleWorkspaceHydrationActive()).toBe(false)
    expect(useSessionGraphSampleStore.getState().enabled).toBe(false)
    expect(useDiagramGraphSampleStore.getState().enabled).toBe(false)
    expect(useGithubGraphSampleStore.getState().enabled).toBe(false)
    expect(useBrowserHtmlDocSampleStore.getState().enabled).toBe(false)
    expect(useAgentFlowSampleStore.getState().enabled).toBe(false)
    expect(useReminderGraphSampleStore.getState().enabled).toBe(false)
    expect(useWorkbenchStore.getState().generatedDiff).toBeNull()
    expect(useWorkbenchStore.getState().diffReady).toBe(false)
    expect(useWorkbenchStore.getState().marketplaceCatalogStatus).toBe('idle')
    expect(useNotificationCenterStore.getState().items).toEqual([])
  })

  it('sync activates with the flag and tears down without it', async () => {
    await expect(
      syncSampleWorkspaceHydration({
        projectId: 'sample-ui-workbench',
        uiSampleWorkspace: true,
      }),
    ).resolves.toBe(true)
    expect(isSampleWorkspaceHydrationActive()).toBe(true)

    await expect(
      syncSampleWorkspaceHydration({
        projectId: 'normal-project',
        uiSampleWorkspace: false,
      }),
    ).resolves.toBe(false)
    expect(isSampleWorkspaceHydrationActive()).toBe(false)
    expect(useDiagramGraphSampleStore.getState().enabled).toBe(false)
  })
})
