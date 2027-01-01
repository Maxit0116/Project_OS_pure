import { beforeEach, describe, expect, it, vi } from 'vitest'
import { useAgentFlowSampleStore } from '../components/AgentFlow/sample/agentFlowSampleStore'
import { useBrowserHtmlDocSampleStore } from '../components/Browser/sample/browserHtmlDocSampleStore'
import { useDiagramGraphSampleStore } from '../components/DiagramGraph/sample/diagramGraphSampleStore'
import { useGithubGraphSampleStore } from '../components/GithubGraph/sample/githubGraphSampleStore'
import { useReminderGraphSampleStore } from '../components/ReminderGraph/sample/reminderGraphSampleStore'
import { useSessionGraphSampleStore } from '../components/SessionGraph/sample/sessionGraphSampleStore'
import { useNotificationCenterStore } from '../state/notificationCenterStore'
import { useWorkbenchStore } from '../state/workbenchStore'
import {
  activateSampleWorkspaceHydration,
  assertSampleViewsPopulated,
  getSampleWorkspaceHydrationStatus,
  syncSampleWorkspaceHydration,
  teardownSampleWorkspaceHydration,
} from './SampleWorkspaceHydrator'
import { detectUiSampleManifest } from './detectUiSampleManifest'
import { SAMPLE_DIFF_RUN_ID } from './sampleDiffFixture'
import { isSampleWorkspaceHydrationActive } from './sampleWorkspaceActive'
import { STAGE_RADIAL_SAMPLE_VIEW_IDS } from './stageRadialSampleViews'
import { SAMPLE_UI_WORKBENCH_ID, UI_SAMPLE_MANIFEST_RELATIVE_PATH } from './types'

const MANIFEST = {
  version: 1 as const,
  id: SAMPLE_UI_WORKBENCH_ID,
  name: 'Atlas Commerce UI Showcase',
  hydrateAllModules: true,
}

describe('detectUiSampleManifest', () => {
  it('returns null when the marker file is missing', async () => {
    const client = {
      getFileContent: vi.fn(async () => {
        throw new Error('ENOENT')
      }),
    }
    await expect(detectUiSampleManifest(client, 'proj')).resolves.toBeNull()
    expect(client.getFileContent).toHaveBeenCalledWith('proj', UI_SAMPLE_MANIFEST_RELATIVE_PATH)
  })

  it('parses a valid marker file', async () => {
    const client = {
      getFileContent: vi.fn(async () => JSON.stringify(MANIFEST)),
    }
    await expect(detectUiSampleManifest(client, 'proj')).resolves.toEqual(MANIFEST)
  })
})

describe('SampleWorkspaceHydrator', () => {
  beforeEach(async () => {
    await teardownSampleWorkspaceHydration()
    useNotificationCenterStore.setState({ items: [], expandedGroups: {} })
    useWorkbenchStore.setState({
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
  })

  it('activates only with hydrateAllModules and populates all 15 views', async () => {
    const client = {
      getFileContent: vi.fn(async () => JSON.stringify(MANIFEST)),
    }
    const ok = await activateSampleWorkspaceHydration({ projectId: 'sample-ui-workbench', client })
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
  })

  it('tears down cleanly so a normal project stays empty of sample state', async () => {
    const client = {
      getFileContent: vi.fn(async () => JSON.stringify(MANIFEST)),
    }
    await activateSampleWorkspaceHydration({ projectId: 'sample-ui-workbench', client })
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

  it('sync activates with manifest and tears down without one', async () => {
    const withManifest = {
      getFileContent: vi.fn(async () => JSON.stringify(MANIFEST)),
    }
    await expect(
      syncSampleWorkspaceHydration({ projectId: 'sample-ui-workbench', client: withManifest }),
    ).resolves.toBe(true)
    expect(isSampleWorkspaceHydrationActive()).toBe(true)

    const normal = {
      getFileContent: vi.fn(async () => {
        throw new Error('missing')
      }),
    }
    await expect(
      syncSampleWorkspaceHydration({ projectId: 'normal-project', client: normal }),
    ).resolves.toBe(false)
    expect(isSampleWorkspaceHydrationActive()).toBe(false)
    expect(useDiagramGraphSampleStore.getState().enabled).toBe(false)
  })
})
