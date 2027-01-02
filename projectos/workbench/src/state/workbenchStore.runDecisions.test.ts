import { afterEach, describe, expect, it, vi } from 'vitest'
import type { ProjectOSApi, RunDecision } from '@contracts/index'
import { createMockSampleWorkspace } from '../../../client/mock-project-os-api-client.js'
import { useWorkbenchStore } from './workbenchStore'

const originalClient = useWorkbenchStore.getState().client
const decision: RunDecision = {
  version: '0.1.0',
  id: 'decision_1',
  projectId: 'sample-graph-saas',
  rootRunId: 'run_1',
  runId: 'run_1',
  kind: 'budget',
  question: 'Continue with a larger budget?',
  options: [{ id: 'continue', label: 'Continue' }, { id: 'stop', label: 'Stop' }],
  status: 'pending',
  revision: 1,
  createdAt: '2026-10-27T00:00:00.000Z',
}

afterEach(() => {
  useWorkbenchStore.setState({
    client: originalClient,
    project: null,
    activeRunId: null,
    decisionRootRunId: null,
    runDecisions: [],
    decisionResolvingIds: [],
    restoredPendingDecisionIds: [],
    delegateLiveWaitSnapshot: null,
    error: null,
  })
})

describe('run decisions state', () => {
  it('loads and resolves the canonical decision without optimistic approval', async () => {
    const workspace = createMockSampleWorkspace()
    const listRunDecisions = vi.fn(async () => [decision])
    const resolveRunDecision = vi.fn(async () => ({
      ...decision,
      status: 'resolved' as const,
      revision: 2,
      answer: { optionId: 'continue' },
      resolvedAt: '2026-10-27T00:01:00.000Z',
    }))
    useWorkbenchStore.setState({
      client: { listRunDecisions, resolveRunDecision } as unknown as ProjectOSApi,
      project: workspace.project,
      activeRunId: 'run_1',
      runDecisions: [],
      decisionResolvingIds: [],
    })

    await useWorkbenchStore.getState().loadRunDecisions()
    expect(useWorkbenchStore.getState().runDecisions).toEqual([decision])
    await useWorkbenchStore.getState().resolveRunDecision(decision, 'continue')

    expect(resolveRunDecision).toHaveBeenCalledWith(
      workspace.project.projectId,
      decision.id,
      decision.revision,
      { optionId: 'continue' },
      'resolved',
    )
    expect(useWorkbenchStore.getState().runDecisions[0]).toMatchObject({
      status: 'resolved',
      revision: 2,
    })
    expect(useWorkbenchStore.getState().decisionResolvingIds).toEqual([])
  })

  it('discards an out-of-order decision response for a no-longer-inspected run', async () => {
    const workspace = createMockSampleWorkspace()
    const finish = new Map<string, (decisions: RunDecision[]) => void>()
    const listRunDecisions = vi.fn((_projectId: string, rootRunId: string) => new Promise<RunDecision[]>((resolve) => {
      finish.set(rootRunId, resolve)
    }))
    useWorkbenchStore.setState({
      client: { listRunDecisions } as unknown as ProjectOSApi,
      project: workspace.project,
      activeRunId: 'root_active',
      decisionRootRunId: null,
      runDecisions: [],
      decisionResolvingIds: [],
      notifyOnPendingDecision: false,
    })

    const firstRequest = useWorkbenchStore.getState().loadRunDecisions('root_history_a')
    const secondRequest = useWorkbenchStore.getState().loadRunDecisions('root_history_b')
    const decisionA = { ...decision, id: 'decision_history_a', rootRunId: 'root_history_a', runId: 'root_history_a' }
    const decisionB = { ...decision, id: 'decision_history_b', rootRunId: 'root_history_b', runId: 'root_history_b' }
    finish.get('root_history_b')!([decisionB])
    await secondRequest
    finish.get('root_history_a')!([decisionA])
    await firstRequest

    expect(useWorkbenchStore.getState().activeRunId).toBe('root_active')
    expect(useWorkbenchStore.getState().decisionRootRunId).toBe('root_history_b')
    expect(useWorkbenchStore.getState().runDecisions).toEqual([decisionB])
  })

  it('loads restored pending decisions for the restart banner and clears them when settled', async () => {
    const workspace = createMockSampleWorkspace()
    const listRestoredPendingDecisions = vi.fn(async () => ({
      rootRunId: 'run_1',
      count: 1,
      decisions: [decision],
    }))
    const resolveRunDecision = vi.fn(async () => ({
      ...decision,
      status: 'resolved' as const,
      revision: 2,
      answer: { optionId: 'continue' },
      resolvedAt: '2026-10-27T00:01:00.000Z',
    }))
    useWorkbenchStore.setState({
      client: {
        listRunDecisions: vi.fn(async () => [decision]),
        listRestoredPendingDecisions,
        resolveRunDecision,
      } as unknown as ProjectOSApi,
      project: workspace.project,
      activeRunId: 'run_1',
      decisionRootRunId: 'run_1',
      runDecisions: [decision],
      restoredPendingDecisionIds: [],
      decisionResolvingIds: [],
    })

    await useWorkbenchStore.getState().loadRestoredPendingDecisions('run_1')
    expect(listRestoredPendingDecisions).toHaveBeenCalledWith(workspace.project.projectId, 'run_1')
    expect(useWorkbenchStore.getState().restoredPendingDecisionIds).toEqual([decision.id])

    useWorkbenchStore.getState().focusRestoredPendingDecision()
    expect(useWorkbenchStore.getState().focusedDecisionId).toBe(decision.id)

    await useWorkbenchStore.getState().resolveRunDecision(decision, 'continue')
    expect(useWorkbenchStore.getState().restoredPendingDecisionIds).toEqual([])
  })

  it('ignores a second resolve while the first submit is in flight', async () => {
    const workspace = createMockSampleWorkspace()
    let release!: (value: RunDecision) => void
    const resolveRunDecision = vi.fn(() => new Promise<RunDecision>((resolve) => {
      release = resolve
    }))
    useWorkbenchStore.setState({
      client: { resolveRunDecision } as unknown as ProjectOSApi,
      project: workspace.project,
      activeRunId: 'run_1',
      runDecisions: [decision],
      decisionResolvingIds: [],
    })

    const first = useWorkbenchStore.getState().resolveRunDecision(decision, 'continue')
    expect(useWorkbenchStore.getState().decisionResolvingIds).toEqual([decision.id])
    expect(useWorkbenchStore.getState().runDecisions[0]?.status).toBe('submitting')

    await useWorkbenchStore.getState().resolveRunDecision(decision, 'stop')
    expect(resolveRunDecision).toHaveBeenCalledTimes(1)

    release({
      ...decision,
      status: 'resolved',
      revision: 2,
      answer: { optionId: 'continue' },
      resolvedAt: '2026-10-27T00:01:00.000Z',
    })
    await first
    expect(useWorkbenchStore.getState().decisionResolvingIds).toEqual([])
  })

  it('refreshes the delegate live-wait snapshot for the parent run', async () => {
    const workspace = createMockSampleWorkspace()
    const snapshot = {
      parentRunId: 'run_parent',
      rootRunId: 'run_root',
      waitingCount: 1,
      updatedAt: '2026-10-27T00:00:01.000Z',
      children: [{
        taskId: 'task_1',
        runId: 'run_child',
        name: 'app/login/page.tsx',
        status: 'running' as const,
        startedAt: '2026-10-27T00:00:00.000Z',
        elapsedMs: 1000,
        updatedAt: '2026-10-27T00:00:01.000Z',
      }],
    }
    const getDelegateLiveWaitSnapshot = vi.fn(async () => snapshot)
    useWorkbenchStore.setState({
      client: { getDelegateLiveWaitSnapshot } as unknown as ProjectOSApi,
      project: workspace.project,
      delegateLiveWaitSnapshot: null,
    })

    await useWorkbenchStore.getState().refreshDelegateLiveWaitSnapshot('run_parent')
    expect(getDelegateLiveWaitSnapshot).toHaveBeenCalledWith('run_parent')
    expect(useWorkbenchStore.getState().delegateLiveWaitSnapshot).toEqual(snapshot)

    useWorkbenchStore.getState().clearDelegateLiveWaitSnapshot()
    expect(useWorkbenchStore.getState().delegateLiveWaitSnapshot).toBeNull()
  })
})
