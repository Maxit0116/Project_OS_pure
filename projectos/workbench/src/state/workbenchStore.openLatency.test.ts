import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import type { ProjectOSApi } from '@contracts/index'
import { createMockSampleWorkspace } from '../../../client/mock-project-os-api-client.js'
import { clearWorkspaceSnapshotCacheForTests, writeWorkspaceSnapshotCache } from './workspaceSnapshotCache'
import { useWorkbenchStore } from './workbenchStore'

const originalClient = useWorkbenchStore.getState().client

function installMemoryLocalStorage() {
  const map = new Map<string, string>()
  const memory = {
    getItem: (key: string) => map.get(key) ?? null,
    setItem: (key: string, value: string) => {
      map.set(key, value)
    },
    removeItem: (key: string) => {
      map.delete(key)
    },
    clear: () => {
      map.clear()
    },
  }
  vi.stubGlobal('localStorage', memory)
  return memory
}

beforeEach(() => {
  installMemoryLocalStorage()
  clearWorkspaceSnapshotCacheForTests()
  vi.stubGlobal(
    'requestIdleCallback',
    (cb: (deadline: { didTimeout: boolean; timeRemaining: () => number }) => void) => {
      const id = setTimeout(() => {
        cb({ didTimeout: false, timeRemaining: () => 12 })
      }, 0)
      return id as unknown as number
    },
  )
  vi.stubGlobal('cancelIdleCallback', (id: number) => clearTimeout(id))
})

afterEach(() => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
  clearWorkspaceSnapshotCacheForTests()
  useWorkbenchStore.setState({
    client: originalClient,
    phase: 'idle',
    project: null,
    graph: null,
    tree: null,
    mapContent: null,
    currentWork: null,
    projectDescription: null,
    settings: null,
    teamSnapshot: null,
    error: null,
    loadingMessage: null,
    isRevalidating: false,
    openLatencyTelemetry: null,
  })
})

function baseDirectory() {
  return {
    people: [],
    agents: [],
    departments: [],
    repos: [],
    channels: [],
    selfPersonId: null,
  }
}

function withOpenClient(partial: Record<string, unknown>): ProjectOSApi {
  return {
    streamStructureScan: vi.fn(() => ({ dispose: vi.fn() })),
    getStructureScanProgress: vi.fn(async () => null),
    getChatSessionIndex: vi.fn(async () => ({ sessions: [] })),
    prefetchMarketplaceCatalogs: undefined,
    ...partial,
  } as unknown as ProjectOSApi
}

describe('loadWorkspaceIntoStore open latency', () => {
  it('reaches phase ready before team/chat/settings hydration finishes', async () => {
    const workspace = createMockSampleWorkspace()
    let resolveSettings!: (value: typeof workspace.settings) => void
    const settingsGate = new Promise<typeof workspace.settings>((resolve) => {
      resolveSettings = resolve
    })
    let resolveTeam!: (value: unknown) => void
    const teamGate = new Promise((resolve) => {
      resolveTeam = resolve
    })

    const getWorkspaceSnapshot = vi.fn(async () => ({
      graph: workspace.graph,
      semanticTree: workspace.semanticTree,
      mapContent: workspace.mapContent,
      currentWork: workspace.currentWork,
      projectDescription: workspace.projectDescription,
      directoryEntries: [],
    }))
    const getSettings = vi.fn(async () => settingsGate)
    const getTeamSnapshot = vi.fn(async () => teamGate)
    const getCollaborationDirectory = vi.fn(
      async () =>
        new Promise(() => {
          /* hang — must not block ready */
        }),
    )

    const client = withOpenClient({
      openWorkspace: vi.fn(async () => ({
        ...workspace.project,
        workspaceRoot: '/tmp/mock-open',
      })),
      getWorkspaceSnapshot,
      getSettings,
      getTeamSnapshot,
      getCollaborationDirectory,
    })

    useWorkbenchStore.setState({ client, phase: 'idle', locale: 'en' })
    const openPromise = useWorkbenchStore.getState().openWorkspace('/tmp/mock-open')

    await vi.waitFor(() => {
      const state = useWorkbenchStore.getState()
      if (state.phase === 'error') {
        throw new Error(`open failed: ${state.error}`)
      }
      expect(state.phase).toBe('ready')
    })
    expect(useWorkbenchStore.getState().settings).toBeNull()
    expect(useWorkbenchStore.getState().teamSnapshot).toBeNull()
    expect(getWorkspaceSnapshot).toHaveBeenCalled()
    expect(getSettings).toHaveBeenCalled()
    expect(getTeamSnapshot).toHaveBeenCalled()
    expect(useWorkbenchStore.getState().openLatencyTelemetry?.workspacePath).toBe('/tmp/mock-open')
    expect(useWorkbenchStore.getState().openLatencyTelemetry?.cacheHit).toBe(false)

    resolveSettings(workspace.settings)
    resolveTeam(null)
    await openPromise

    await vi.waitFor(() => {
      expect(useWorkbenchStore.getState().settings).toEqual(workspace.settings)
    })
    expect(useWorkbenchStore.getState().isRevalidating).toBe(false)
  })

  it('falls back to six getters when getWorkspaceSnapshot is missing', async () => {
    const workspace = createMockSampleWorkspace()
    const getProjectGraph = vi.fn(async () => workspace.graph)
    const getSemanticTree = vi.fn(async () => workspace.semanticTree)
    const getMapContent = vi.fn(async () => workspace.mapContent)
    const getCurrentWork = vi.fn(async () => workspace.currentWork)
    const getProjectDescription = vi.fn(async () => workspace.projectDescription)
    const listWorkspaceDirectory = vi.fn(async () => [])
    const getSettings = vi.fn(async () => workspace.settings)
    const getTeamSnapshot = vi.fn(async () => null)
    const getCollaborationDirectory = vi.fn(async () => baseDirectory())

    const client = withOpenClient({
      openWorkspace: vi.fn(async () => ({
        ...workspace.project,
        workspaceRoot: '/tmp/mock-open',
      })),
      getProjectGraph,
      getSemanticTree,
      getMapContent,
      getCurrentWork,
      getProjectDescription,
      listWorkspaceDirectory,
      getSettings,
      getTeamSnapshot,
      getCollaborationDirectory,
    })

    useWorkbenchStore.setState({ client, phase: 'idle', locale: 'en' })
    await useWorkbenchStore.getState().openWorkspace('/tmp/mock-open')

    expect(useWorkbenchStore.getState().phase).toBe('ready')
    expect(getProjectGraph).toHaveBeenCalled()
    expect(getSemanticTree).toHaveBeenCalled()
    expect(getMapContent).toHaveBeenCalled()
    expect(getCurrentWork).toHaveBeenCalled()
    expect(getProjectDescription).toHaveBeenCalled()
  })

  it('hydrates from SWR cache while revalidating live snapshot', async () => {
    const workspace = createMockSampleWorkspace()
    const project = {
      ...workspace.project,
      workspaceRoot: '/tmp/cached-open',
    }
    writeWorkspaceSnapshotCache(project, {
      graph: workspace.graph,
      tree: workspace.semanticTree,
      mapContent: workspace.mapContent,
      currentWork: workspace.currentWork,
      projectDescription: workspace.projectDescription,
      directoryEntries: [],
    })

    let resolveSnapshot!: (value: unknown) => void
    const snapshotGate = new Promise((resolve) => {
      resolveSnapshot = resolve
    })

    const getWorkspaceSnapshot = vi.fn(async () => snapshotGate)
    const client = withOpenClient({
      openWorkspace: vi.fn(async () => project),
      getWorkspaceSnapshot,
      getSettings: vi.fn(async () => workspace.settings),
      getTeamSnapshot: vi.fn(async () => null),
      getCollaborationDirectory: vi.fn(async () => baseDirectory()),
    })

    useWorkbenchStore.setState({ client, phase: 'idle', locale: 'en' })
    const openPromise = useWorkbenchStore.getState().openWorkspace('/tmp/cached-open')

    await vi.waitFor(() => {
      expect(useWorkbenchStore.getState().phase).toBe('ready')
      expect(useWorkbenchStore.getState().isRevalidating).toBe(true)
      expect(useWorkbenchStore.getState().graph).toEqual(workspace.graph)
    })
    expect(useWorkbenchStore.getState().openLatencyTelemetry?.cacheHit).toBe(true)

    resolveSnapshot({
      graph: workspace.graph,
      semanticTree: workspace.semanticTree,
      mapContent: workspace.mapContent,
      currentWork: workspace.currentWork,
      projectDescription: workspace.projectDescription,
      directoryEntries: [],
    })
    await openPromise
    expect(useWorkbenchStore.getState().isRevalidating).toBe(false)
    expect(getWorkspaceSnapshot).toHaveBeenCalled()
  })

  it('ignores stale secondary hydrate after rapid project switch', async () => {
    const workspaceA = createMockSampleWorkspace()
    const workspaceB = createMockSampleWorkspace()
    const projectA = {
      ...workspaceA.project,
      projectId: 'proj_a_open',
      workspaceRoot: '/tmp/a',
    }
    const projectB = {
      ...workspaceB.project,
      projectId: 'proj_b_open',
      workspaceRoot: '/tmp/b',
    }

    let resolveSettingsA!: (value: typeof workspaceA.settings) => void
    const settingsA = new Promise<typeof workspaceA.settings>((resolve) => {
      resolveSettingsA = resolve
    })

    const client = withOpenClient({
      openWorkspace: vi.fn(async (path: string) =>
        path.includes('/a') ? projectA : projectB,
      ),
      getWorkspaceSnapshot: vi.fn(async (projectId: string) => {
        const ws = projectId === projectA.projectId ? workspaceA : workspaceB
        return {
          graph: ws.graph,
          semanticTree: ws.semanticTree,
          mapContent: ws.mapContent,
          currentWork: ws.currentWork,
          projectDescription: ws.projectDescription,
          directoryEntries: [],
        }
      }),
      getSettings: vi.fn(async (projectId: string) => {
        if (projectId === projectA.projectId) return settingsA
        return workspaceB.settings
      }),
      getTeamSnapshot: vi.fn(async () => null),
      getCollaborationDirectory: vi.fn(async () => baseDirectory()),
    })

    useWorkbenchStore.setState({ client, phase: 'idle', locale: 'en' })
    const openA = useWorkbenchStore.getState().openWorkspace('/tmp/a')
    await vi.waitFor(() => {
      const state = useWorkbenchStore.getState()
      if (state.phase === 'error') {
        throw new Error(`open A failed: ${state.error}`)
      }
      expect(state.project?.projectId).toBe(projectA.projectId)
      expect(state.phase).toBe('ready')
    })
    await useWorkbenchStore.getState().openWorkspace('/tmp/b')
    await vi.waitFor(() => {
      expect(useWorkbenchStore.getState().project?.projectId).toBe(projectB.projectId)
    })
    resolveSettingsA(workspaceA.settings)
    await openA
    expect(useWorkbenchStore.getState().project?.projectId).toBe(projectB.projectId)
    await vi.waitFor(() => {
      expect(useWorkbenchStore.getState().settings).toEqual(workspaceB.settings)
    })
  })
})
