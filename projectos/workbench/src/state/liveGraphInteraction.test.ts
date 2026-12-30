import { beforeEach, describe, expect, it, vi } from 'vitest'

import type { ProjectOSApi } from '@contracts/index'
import { emptyComposerDraft } from '@contracts/index'
import { applyAgentRunEventToOverlay, emptyExecutionOverlay } from '../../../services/live-graph/index.js'
import { useWorkbenchStore } from './workbenchStore'

describe('Live Graph Phase 3 interaction', () => {
  beforeEach(() => {
    useWorkbenchStore.setState({
      composerDraft: emptyComposerDraft(),
      graph: {
        nodes: [
          {
            id: 'code_login',
            name: 'LoginPage',
            level: 'code',
            elementType: 'code_element',
            linkedFiles: [{ path: 'app/login/page.tsx', role: 'implements', summary: '' }],
          },
        ],
      } as never,
      flowStatus: 'idle',
      activeRunId: null,
      liveGraphPausedRunId: null,
      verificationCommandApproval: null,
      rightPanelTab: 'chat',
      pushToast: vi.fn(),
      locale: 'en',
    })
  })

  it('addGraphContextFromNode attaches a file without inventing write scope', () => {
    useWorkbenchStore.getState().addGraphContextFromNode('code_login')
    const draft = useWorkbenchStore.getState().composerDraft
    expect(draft.attachments).toHaveLength(1)
    expect(draft.attachments[0]?.ref).toEqual({
      kind: 'file',
      path: 'app/login/page.tsx',
    })
  })

  it('pauseAgentFromGraph interrupts and keeps paused run id for resume', async () => {
    const dispose = vi.fn()
    const pauseAgentRun = vi.fn(async () => ({
      runId: 'run_pause',
      projectId: 'proj_1',
      kind: 'feature_change' as const,
      status: 'interrupted' as const,
      relatedNodeIds: [],
      relatedFiles: [],
      scope: { kind: 'global' as const },
      startedAt: '2026-10-20T00:00:00.000Z',
      completedAt: '2026-10-20T00:00:01.000Z',
    }))
    useWorkbenchStore.setState({
      client: { pauseAgentRun } as unknown as ProjectOSApi,
      activeRunId: 'run_pause',
      flowStatus: 'running',
      runDisposable: { dispose },
      executionOverlay: null,
      graph: useWorkbenchStore.getState().graph,
    })

    await useWorkbenchStore.getState().pauseAgentFromGraph()

    expect(dispose).toHaveBeenCalledOnce()
    expect(pauseAgentRun).toHaveBeenCalledWith('run_pause')
    expect(useWorkbenchStore.getState().activeRunId).toBeNull()
    expect(useWorkbenchStore.getState().liveGraphPausedRunId).toBe('run_pause')
    expect(useWorkbenchStore.getState().flowStatus).toBe('interrupted')
  })

  it('rejectFromGraph clears verification approval without approving', () => {
    useWorkbenchStore.setState({
      verificationCommandApproval: {
        status: 'approval_required',
        projectId: 'proj_1',
        commandSetHash: `sha256:${'a'.repeat(64)}`,
        commands: [{ command: 'npm', args: ['test'], timeoutMs: 60_000 }],
      },
    })
    useWorkbenchStore.getState().rejectFromGraph()
    expect(useWorkbenchStore.getState().verificationCommandApproval).toBeNull()
  })

  it('manages multi-run focus, display toggles, dismiss, and tool-policy approval', async () => {
    const ov = applyAgentRunEventToOverlay(
      emptyExecutionOverlay('run_tp', '2026-10-20T01:00:00.000Z'),
      {
        eventId: 'e1',
        runId: 'run_tp',
        timestamp: '2026-10-20T01:00:01.000Z',
        type: 'tool_policy_decision',
        payload: { tool: 'shell:rm', decision: 'ask', reason: 'check' },
      } as never,
      [],
    )
    useWorkbenchStore.setState({
      executionOverlay: ov,
      liveOverlaysByRootRunId: { run_tp: ov },
      liveGraphFocusRunId: null,
      liveGraphShowReadEdges: false,
      verificationCommandApproval: null,
    })

    useWorkbenchStore.getState().setLiveGraphFocusRun('run_tp')
    useWorkbenchStore.getState().setLiveGraphOption({ showReadEdges: true, followAgent: true })
    expect(useWorkbenchStore.getState().liveGraphFocusRunId).toBe('run_tp')
    expect(useWorkbenchStore.getState().liveGraphShowReadEdges).toBe(true)
    expect(useWorkbenchStore.getState().liveGraphFollowAgent).toBe(true)

    await useWorkbenchStore.getState().approveFromGraph()
    const afterApprove = useWorkbenchStore.getState().executionOverlay!
    expect(
      Object.values(afterApprove.activitiesById).every((a) => a.status !== 'running'),
    ).toBe(true)

    useWorkbenchStore.getState().dismissLiveGraphRun('run_tp')
    expect(useWorkbenchStore.getState().liveOverlaysByRootRunId).toEqual({})
    expect(useWorkbenchStore.getState().liveGraphFocusRunId).toBeNull()
  })

  it('persists tool-policy approval via client and remaps overlays on assignLiveGraphFileOwner', async () => {
    const resolveToolPolicyApproval = vi.fn(async () => ({
      approvalId: 'audit_1',
      recorded: true,
    }))
    const assignFileOwner = vi.fn(async () => ({}))
    const updatedGraph = {
      nodes: [
        { id: 'cmp_utils', name: 'Utils', level: 'component', elementType: 'component', linkedFiles: [] },
      ],
      edges: [],
      fileIndex: [{ path: 'lib/unmapped.ts', nodeIds: ['cmp_utils'] }],
    }
    const getProjectGraph = vi.fn(async () => updatedGraph)
    const getSemanticTree = vi.fn(async () => ({ nodes: [] }))

    const bgOverlay = applyAgentRunEventToOverlay(
      emptyExecutionOverlay('run_bg', '2026-10-20T01:00:00.000Z'),
      {
        eventId: 'e_u',
        runId: 'run_bg',
        timestamp: '2026-10-20T01:00:01.000Z',
        type: 'file_read',
        payload: { path: 'lib/unmapped.ts', byteLength: 5, status: 'ok' },
      } as never,
      [],
    )
    const tpOverlay = applyAgentRunEventToOverlay(
      emptyExecutionOverlay('run_fg', '2026-10-20T01:00:00.000Z'),
      {
        eventId: 'e_tp',
        runId: 'run_fg',
        timestamp: '2026-10-20T01:00:02.000Z',
        type: 'tool_policy_decision',
        payload: { tool: 'shell:npm', decision: 'ask', reason: 'check' },
      } as never,
      [],
    )

    useWorkbenchStore.setState({
      project: { projectId: 'proj_1' } as never,
      client: {
        resolveToolPolicyApproval,
        assignFileOwner,
        getProjectGraph,
        getSemanticTree,
      } as unknown as ProjectOSApi,
      executionOverlay: tpOverlay,
      liveOverlaysByRootRunId: { run_bg: bgOverlay, run_fg: tpOverlay },
      verificationCommandApproval: null,
    })

    await useWorkbenchStore.getState().approveFromGraph()
    expect(resolveToolPolicyApproval).toHaveBeenCalledWith('proj_1', {
      runId: 'run_fg',
      tool: 'shell:npm',
      decision: 'allow',
    })

    await useWorkbenchStore.getState().assignLiveGraphFileOwner('lib/unmapped.ts', 'cmp_utils')
    expect(assignFileOwner).toHaveBeenCalledWith('proj_1', 'lib/unmapped.ts', 'cmp_utils')
    const remappedBg = useWorkbenchStore.getState().liveOverlaysByRootRunId.run_bg!
    expect(remappedBg.unmappedActivityIds).toEqual([])
    expect(remappedBg.activityIdsByNodeId.cmp_utils?.length).toBe(1)
  })
})
