import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { readyRepoOpenSilentUntil } from './repoOpenSilentWindow'

describe('central repo-open silent gate', () => {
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

  it('pushNotification forces silent during the repo-open window unless urgent', async () => {
    const { useWorkbenchStore } = await import('./workbenchStore')
    const { useNotificationCenterStore } = await import('./notificationCenterStore')

    useNotificationCenterStore.setState({ items: [] })
    useWorkbenchStore.setState({
      repoOpenSilentUntilMs: readyRepoOpenSilentUntil(),
    })

    useNotificationCenterStore.getState().pushNotification({
      kind: 'toast_info',
      title: 'Catch-up',
      body: 'Should be silent',
    })
    expect(useNotificationCenterStore.getState().items[0]?.silent).toBe(true)
    expect(
      useNotificationCenterStore.getState().items.filter((item) => item.status === 'active' && !item.silent),
    ).toHaveLength(0)

    useNotificationCenterStore.getState().pushNotification({
      kind: 'toast_warning',
      title: 'Urgent',
      body: 'User action feedback',
      urgent: true,
    })
    const urgent = useNotificationCenterStore.getState().items.find((item) => item.body === 'User action feedback')
    expect(urgent?.silent).toBeFalsy()
    expect(urgent?.status).toBe('active')
  })

  it('pushToast forces mailbox during the repo-open window unless urgent', async () => {
    const { useWorkbenchStore } = await import('./workbenchStore')
    const { useNotificationCenterStore } = await import('./notificationCenterStore')

    useNotificationCenterStore.setState({ items: [] })
    useWorkbenchStore.setState({
      toasts: [],
      locale: 'en',
      repoOpenSilentUntilMs: readyRepoOpenSilentUntil(),
    })

    useWorkbenchStore.getState().pushToast({
      type: 'success',
      message: 'Background complete',
      delivery: 'popup',
    })
    expect(useWorkbenchStore.getState().toasts).toEqual([])
    expect(useNotificationCenterStore.getState().items).toMatchObject([
      { silent: true, body: 'Background complete' },
    ])

    useWorkbenchStore.getState().pushToast({
      type: 'info',
      message: 'Saved just now',
      delivery: 'popup',
      urgent: true,
    })
    expect(useWorkbenchStore.getState().toasts).toHaveLength(1)
    expect(useWorkbenchStore.getState().toasts[0]?.message).toBe('Saved just now')
  })

  it('auto structure scan completion after 15s+ goes to mailbox; manual may popup', async () => {
    const { useWorkbenchStore, attachStructureScanSubscription } = await import('./workbenchStore')
    const { useNotificationCenterStore } = await import('./notificationCenterStore')
    const listeners: Array<(event: {
      type: string
      scanId: string
      projectId: string
      timestamp: string
      message?: string
    }) => void> = []

    const client = {
      streamStructureScan: vi.fn((_projectId: string, listener: (event: never) => void) => {
        listeners.push(listener as never)
        return { dispose: vi.fn() }
      }),
      getStructureScanProgress: vi.fn(async () => null),
      getProjectGraph: vi.fn(async () => ({
        projectId: 'p1',
        nodes: [{ id: 'sys', level: 'context' }],
        edges: [],
        fileIndex: [],
      })),
      getSemanticTree: vi.fn(async () => ({ roots: [] })),
    }

    useNotificationCenterStore.setState({ items: [] })
    useWorkbenchStore.setState({
      project: { projectId: 'p1', workspaceRoot: '/tmp/p1', displayName: 'P1' } as never,
      client: client as never,
      locale: 'en',
      structureScanProgress: {
        scanId: 'scan-auto',
        projectId: 'p1',
        status: 'running',
        mode: 'regenerate',
        steps: [],
        startedAt: '2026-01-01T00:00:00.000Z',
        updatedAt: '2026-01-01T00:00:00.000Z',
      } as never,
      structureRescanLoading: true,
      structureScanDisposable: null,
      structureScanInitiator: 'auto',
      toasts: [],
      // Silent window already expired (scan took 15s+).
      repoOpenSilentUntilMs: Date.now() - 1,
      graph: null,
    })

    attachStructureScanSubscription(
      'p1',
      client as never,
      'en',
      () => useWorkbenchStore.getState(),
      (partial) => useWorkbenchStore.setState(partial as never),
    )

    listeners[0]?.({
      type: 'scan_completed',
      scanId: 'scan-auto',
      projectId: 'p1',
      timestamp: '2026-01-01T00:00:15.000Z',
    })
    await vi.runAllTimersAsync()

    expect(useWorkbenchStore.getState().toasts).toEqual([])
    expect(
      useNotificationCenterStore.getState().items.some(
        (item) => item.silent === true && item.body.length > 0,
      ),
    ).toBe(true)

    // Manual rescan after the silent window may popup.
    useNotificationCenterStore.setState({ items: [] })
    useWorkbenchStore.setState({
      toasts: [],
      structureScanInitiator: 'manual',
      structureScanProgress: {
        scanId: 'scan-manual',
        projectId: 'p1',
        status: 'running',
        mode: 'regenerate',
        steps: [],
        startedAt: '2026-01-01T00:00:00.000Z',
        updatedAt: '2026-01-01T00:00:00.000Z',
      } as never,
      structureRescanLoading: true,
      structureScanDisposable: null,
      repoOpenSilentUntilMs: Date.now() - 1,
    })
    const manualListeners: Array<(event: {
      type: string
      scanId: string
      projectId: string
      timestamp: string
    }) => void> = []
    const manualClient = {
      ...client,
      streamStructureScan: vi.fn((_projectId: string, listener: (event: never) => void) => {
        manualListeners.push(listener as never)
        return { dispose: vi.fn() }
      }),
      getStructureScanProgress: vi.fn(async () => null),
    }
    attachStructureScanSubscription(
      'p1',
      manualClient as never,
      'en',
      () => useWorkbenchStore.getState(),
      (partial) => useWorkbenchStore.setState(partial as never),
    )
    expect(useWorkbenchStore.getState().structureScanInitiator).toBe('manual')
    manualListeners[0]?.({
      type: 'scan_completed',
      scanId: 'scan-manual',
      projectId: 'p1',
      timestamp: '2026-01-01T00:00:02.000Z',
    })
    // Flush the graph-refresh microtasks without advancing toast auto-dismiss timers.
    await Promise.resolve()
    await Promise.resolve()
    await Promise.resolve()

    expect(useWorkbenchStore.getState().toasts.length).toBeGreaterThan(0)
  })

  it('loadRunDecisions hydrated decisions go silently to mailbox', async () => {
    const { useWorkbenchStore } = await import('./workbenchStore')
    const { useNotificationCenterStore } = await import('./notificationCenterStore')

    const decisionId = `decision_hydrate_${Math.random().toString(36).slice(2)}`
    const decision = {
      version: '0.1.0',
      id: decisionId,
      projectId: 'p1',
      rootRunId: 'run_hydrate',
      runId: 'run_hydrate',
      kind: 'clarification',
      question: 'Hydrated?',
      options: [{ id: 'yes', label: 'Yes' }],
      status: 'pending',
      revision: 1,
      createdAt: new Date().toISOString(),
    }

    useNotificationCenterStore.setState({ items: [] })
    useWorkbenchStore.setState({
      project: { projectId: 'p1', workspaceRoot: '/tmp/p1', displayName: 'P1' } as never,
      client: {
        listRunDecisions: vi.fn(async () => [decision]),
      } as never,
      locale: 'en',
      notifyOnPendingDecision: true,
      windowFocused: true,
      activeRunId: null,
      decisionRootRunId: null,
      runDecisions: [],
      toasts: [],
      repoOpenSilentUntilMs: 0,
    })

    await useWorkbenchStore.getState().loadRunDecisions('run_hydrate')

    const items = useNotificationCenterStore.getState().items.filter(
      (item) => item.decisionId === decisionId,
    )
    expect(items).toHaveLength(1)
    expect(items[0]?.silent).toBe(true)
    // Hydration must not steal focus into chat.
    expect(useWorkbenchStore.getState().focusedDecisionId).not.toBe(decisionId)
  })

  it('switching repos clears reminderGraphStore and previous banners/toasts', async () => {
    const { useWorkbenchStore } = await import('./workbenchStore')
    const { useNotificationCenterStore } = await import('./notificationCenterStore')
    const { useReminderGraphStore } = await import('./reminderGraphStore')
    const { useTeamBoardStore } = await import('./teamBoardStore')

    useNotificationCenterStore.setState({ items: [] })
    useNotificationCenterStore.getState().pushNotification({
      kind: 'toast_info',
      title: 'Old',
      body: 'Previous repo banner',
      urgent: true,
    })
    expect(
      useNotificationCenterStore.getState().items.some((item) => item.status === 'active'),
    ).toBe(true)

    useWorkbenchStore.setState({
      toasts: [{ id: 't1', type: 'info', message: 'old toast' }],
      locale: 'en',
      client: {
        openWorkspace: vi.fn(async () => {
          throw new Error('stop after open start')
        }),
      } as never,
    })
    useReminderGraphStore.setState({
      document: { version: 1, composerMode: 'ask', lastSyncChangelog: [], items: [] } as never,
      selectedId: 'keep-me',
    })
    useTeamBoardStore.setState({ loadedProjectId: 'old-project' })

    await useWorkbenchStore.getState().openWorkspace('/tmp/next-repo').catch(() => undefined)

    expect(useWorkbenchStore.getState().toasts).toEqual([])
    expect(
      useNotificationCenterStore.getState().items.filter((item) => item.status === 'active'),
    ).toHaveLength(0)
    expect(useReminderGraphStore.getState().document).toBeNull()
    expect(useReminderGraphStore.getState().selectedId).toBeNull()
    expect(useTeamBoardStore.getState().loadedProjectId).toBeNull()
  })
})
