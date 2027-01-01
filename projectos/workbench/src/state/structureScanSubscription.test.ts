import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { StructureScanProgress, StructureScanProgressEvent } from '@contracts/index'
import { createPlannedStructureScanSteps } from '../../../contracts/structure-scan-progress.js'

describe('structure scan subscription completion', () => {
  let data: Map<string, string>

  beforeEach(() => {
    vi.resetModules()
    vi.useFakeTimers()
    data = new Map()
    vi.stubGlobal('localStorage', {
      getItem: (key: string) => data.get(key) ?? null,
      setItem: (key: string, value: string) => void data.set(key, value),
      removeItem: (key: string) => void data.delete(key),
      clear: () => data.clear(),
    })
  })

  afterEach(() => {
    vi.useRealTimers()
    vi.unstubAllGlobals()
  })

  function successProgress(scanId: string): StructureScanProgress {
    return {
      scanId,
      projectId: 'p1',
      status: 'success',
      mode: 'regenerate',
      steps: createPlannedStructureScanSteps().map((step) => ({
        ...step,
        status: 'complete' as const,
      })),
      startedAt: '2026-01-01T00:00:00.000Z',
      updatedAt: '2026-01-01T00:00:00.000Z',
    }
  }

  function runningProgress(scanId: string): StructureScanProgress {
    return {
      ...successProgress(scanId),
      status: 'running',
      steps: createPlannedStructureScanSteps(),
    }
  }

  async function attach(client: {
    streamStructureScan: unknown
    getStructureScanProgress: unknown
    getProjectGraph: unknown
    getSemanticTree: unknown
  }) {
    const { useWorkbenchStore, attachStructureScanSubscription } = await import('./workbenchStore')
    useWorkbenchStore.setState({
      project: { projectId: 'p1', workspaceRoot: '/tmp/p1', displayName: 'P1' } as never,
      client: client as never,
      locale: 'en',
      structureScanProgress: null,
      structureRescanLoading: false,
      structureScanDisposable: null,
      structureScanInitiator: 'auto',
      toasts: [],
      repoOpenSilentUntilMs: 0,
      graph: null,
    })
    attachStructureScanSubscription(
      'p1',
      client as never,
      'en',
      () => useWorkbenchStore.getState(),
      (partial) => useWorkbenchStore.setState(partial as never),
    )
    return useWorkbenchStore
  }

  it('hides the card when the scan already finished before subscription', async () => {
    const client = {
      streamStructureScan: vi.fn(() => ({ dispose: vi.fn() })),
      getStructureScanProgress: vi.fn(async () => successProgress('scan-done')),
      getProjectGraph: vi.fn(async () => ({
        projectId: 'p1',
        nodes: [{ id: 'sys', level: 'context' }],
        edges: [],
        fileIndex: [],
      })),
      getSemanticTree: vi.fn(async () => ({ roots: [] })),
    }

    const useWorkbenchStore = await attach(client)
    await vi.runAllTimersAsync()

    expect(useWorkbenchStore.getState().structureScanProgress).toBeNull()
    expect(client.getProjectGraph).toHaveBeenCalled()
  })

  it('does not resurrect a cleared card from a late success snapshot', async () => {
    const progressDeferred: {
      resolve: (value: StructureScanProgress | null) => void
    } = {
      resolve: () => undefined,
    }
    const listeners: Array<(event: StructureScanProgressEvent) => void> = []

    const client = {
      streamStructureScan: vi.fn((_projectId: string, listener: (event: StructureScanProgressEvent) => void) => {
        listeners.push(listener)
        return { dispose: vi.fn() }
      }),
      getStructureScanProgress: vi.fn(
        () =>
          new Promise<StructureScanProgress | null>((resolve) => {
            progressDeferred.resolve = resolve
          }),
      ),
      getProjectGraph: vi.fn(async () => ({
        projectId: 'p1',
        nodes: [{ id: 'sys', level: 'context' }],
        edges: [],
        fileIndex: [],
      })),
      getSemanticTree: vi.fn(async () => ({ roots: [] })),
    }

    const useWorkbenchStore = await attach(client)
    useWorkbenchStore.setState({ structureScanProgress: runningProgress('scan-late') })

    listeners[0]?.({
      type: 'scan_completed',
      scanId: 'scan-late',
      projectId: 'p1',
      timestamp: '2026-01-01T00:00:02.000Z',
    })
    await vi.runAllTimersAsync()
    expect(useWorkbenchStore.getState().structureScanProgress).toBeNull()

    progressDeferred.resolve(successProgress('scan-late'))
    await vi.runAllTimersAsync()

    expect(useWorkbenchStore.getState().structureScanProgress).toBeNull()
  })

  it('clears the card even when graph refresh fails after completion', async () => {
    const listeners: Array<(event: StructureScanProgressEvent) => void> = []
    const client = {
      streamStructureScan: vi.fn((_projectId: string, listener: (event: StructureScanProgressEvent) => void) => {
        listeners.push(listener)
        return { dispose: vi.fn() }
      }),
      getStructureScanProgress: vi.fn(async () => runningProgress('scan-fail-refresh')),
      getProjectGraph: vi.fn(async () => {
        throw new Error('graph boom')
      }),
      getSemanticTree: vi.fn(async () => {
        throw new Error('tree boom')
      }),
    }

    const useWorkbenchStore = await attach(client)
    await Promise.resolve()
    expect(useWorkbenchStore.getState().structureScanProgress?.status).toBe('running')

    listeners[0]?.({
      type: 'scan_completed',
      scanId: 'scan-fail-refresh',
      projectId: 'p1',
      timestamp: '2026-01-01T00:00:02.000Z',
    })
    await vi.runAllTimersAsync()

    expect(useWorkbenchStore.getState().structureScanProgress).toBeNull()
  })

  it('shows a running card and hides once the graph refresh finishes', async () => {
    const listeners: Array<(event: StructureScanProgressEvent) => void> = []
    const client = {
      streamStructureScan: vi.fn((_projectId: string, listener: (event: StructureScanProgressEvent) => void) => {
        listeners.push(listener)
        return { dispose: vi.fn() }
      }),
      getStructureScanProgress: vi.fn(async () => runningProgress('scan-live')),
      getProjectGraph: vi.fn(async () => ({
        projectId: 'p1',
        projectName: 'P1',
        nodes: [{ id: 'sys', level: 'context', label: 'System' }],
        edges: [],
        fileIndex: [],
      })),
      getSemanticTree: vi.fn(async () => ({ roots: [] })),
    }

    const useWorkbenchStore = await attach(client)
    await Promise.resolve()
    expect(useWorkbenchStore.getState().structureScanProgress?.status).toBe('running')

    listeners[0]?.({
      type: 'scan_completed',
      scanId: 'scan-live',
      projectId: 'p1',
      timestamp: '2026-01-01T00:00:02.000Z',
    })
    await vi.runAllTimersAsync()

    expect(useWorkbenchStore.getState().structureScanProgress).toBeNull()
    expect(useWorkbenchStore.getState().graph?.nodes?.length).toBeGreaterThan(0)
  })
})
