import { beforeEach, describe, expect, it, vi } from 'vitest'
import { normalizeLoopGraphDocument } from '@contracts/index'
import { useLoopGraphStore } from './loopGraphStore'
import { useWorkbenchStore } from './workbenchStore'

const baseDoc = normalizeLoopGraphDocument({
  version: '0.1.0',
  id: 'loop_store',
  projectId: 'proj',
  title: 'Store loop',
  draft: { revision: 0, graphPrompt: '', nodes: [], edges: [] },
  approvedSpecs: [],
  instances: [],
  linkedSessionIds: [],
  createdAt: '2026-01-01T00:00:00.000Z',
  updatedAt: '2026-01-01T00:00:00.000Z',
})

describe('loopGraphStore authoring actions', () => {
  beforeEach(() => {
    useLoopGraphStore.getState().clear()
    useLoopGraphStore.setState({
      document: {
        ...baseDoc,
        composerMode: 'ask',
        draftGoalContext: {
          goal: 'Ship login',
          constraints: [],
          doneWhen: [],
          outOfScope: [],
          openQuestions: [{ id: 'q1', question: 'Done when?' }],
          status: 'draft',
          revision: 1,
          updatedAt: '2026-01-01T00:00:00.000Z',
          sourceThreadLength: 1,
        },
      },
      activeLoopId: 'loop_store',
      composerDraft: 'more detail',
      composerSheet: 'none',
      authoringBusy: false,
      error: null,
    })
  })

  it('gates Ask send while clarifying questions are unanswered', async () => {
    const send = vi.fn()
    useWorkbenchStore.setState({
      client: { sendLoopAuthoringTurn: send } as never,
      project: { projectId: 'proj' } as never,
    })

    await useLoopGraphStore.getState().sendAuthoringTurn()
    expect(send).not.toHaveBeenCalled()
    expect(useLoopGraphStore.getState().error).toMatch(/clarifying/i)
  })

  it('toggles bookmark sheets mutually exclusively', () => {
    useLoopGraphStore.getState().toggleComposerSheet('flow')
    expect(useLoopGraphStore.getState().composerSheet).toBe('flow')
    useLoopGraphStore.getState().toggleComposerSheet('context')
    expect(useLoopGraphStore.getState().composerSheet).toBe('context')
    useLoopGraphStore.getState().toggleComposerSheet('clarify')
    expect(useLoopGraphStore.getState().composerSheet).toBe('clarify')
    useLoopGraphStore.getState().toggleComposerSheet('clarify')
    expect(useLoopGraphStore.getState().composerSheet).toBe('none')
    useLoopGraphStore.getState().setComposerDraft('hello')
    expect(useLoopGraphStore.getState().composerDraft).toBe('hello')
  })

  it('opens the clarifications sheet after an Ask turn that needs answers', async () => {
    const send = vi.fn(async () =>
      normalizeLoopGraphDocument({
        ...baseDoc,
        composerMode: 'ask',
        draftGoalContext: {
          goal: 'Ship login',
          constraints: [],
          doneWhen: [],
          outOfScope: [],
          openQuestions: [{ id: 'q1', question: 'Done when?' }],
          status: 'draft',
          revision: 1,
          updatedAt: '2026-01-01T00:00:00.000Z',
          sourceThreadLength: 1,
        },
      }),
    )
    useLoopGraphStore.setState({
      document: { ...baseDoc, composerMode: 'ask', draftGoalContext: undefined },
      composerDraft: 'Ship login',
      composerSheet: 'none',
      authoringEngine: 'provider',
    })
    useWorkbenchStore.setState({
      client: {
        sendLoopAuthoringTurn: send,
        listLoopGraphs: vi.fn(async () => []),
      } as never,
      project: { projectId: 'proj' } as never,
    })

    await useLoopGraphStore.getState().sendAuthoringTurn()
    expect(send).toHaveBeenCalled()
    // Default user entry must request the real provider path.
    expect(send.mock.calls[0]?.[2]).toMatchObject({ useProvider: true })
    expect(useLoopGraphStore.getState().composerSheet).toBe('clarify')
  })

  it('sendAuthoringTurn includes focus and selectedEdgeId from authoringFocus', async () => {
    const send = vi.fn(async () =>
      normalizeLoopGraphDocument({
        ...baseDoc,
        composerMode: 'edit',
      }),
    )
    useLoopGraphStore.setState({
      document: {
        ...baseDoc,
        composerMode: 'edit',
        draft: {
          ...baseDoc.draft,
          nodes: [
            {
              id: 'a',
              title: 'A',
              prompt: '',
              position: { x: 0, y: 0 },
            },
            {
              id: 'b',
              title: 'B',
              prompt: '',
              position: { x: 100, y: 0 },
            },
          ],
          edges: [
            {
              id: 'e1',
              source: 'a',
              target: 'b',
              kind: 'depends',
            },
          ],
        },
      },
      composerDraft: 'describe the handoff',
      authoringEngine: 'provider',
      authoringFocus: { type: 'edge', id: 'e1' },
      canvasSelectedEdgeId: 'e1',
      activeLoopId: 'loop_store',
    })
    useWorkbenchStore.setState({
      client: {
        sendLoopAuthoringTurn: send,
        listLoopGraphs: vi.fn(async () => []),
      } as never,
      project: { projectId: 'proj' } as never,
    })
    await useLoopGraphStore.getState().sendAuthoringTurn()
    expect(send.mock.calls[0]?.[2]).toMatchObject({
      useProvider: true,
      focus: { type: 'edge', id: 'e1' },
      selectedEdgeId: 'e1',
    })
  })

  it('rules engine is explicit user choice and sends useProvider:false', async () => {
    const send = vi.fn(async () =>
      normalizeLoopGraphDocument({
        ...baseDoc,
        composerMode: 'edit',
      }),
    )
    useLoopGraphStore.setState({
      document: { ...baseDoc, composerMode: 'edit' },
      composerDraft: 'tweak timeout',
      authoringEngine: 'rules',
      activeLoopId: 'loop_store',
    })
    useWorkbenchStore.setState({
      client: {
        sendLoopAuthoringTurn: send,
        listLoopGraphs: vi.fn(async () => []),
      } as never,
      project: { projectId: 'proj' } as never,
    })
    await useLoopGraphStore.getState().sendAuthoringTurn()
    expect(send.mock.calls[0]?.[2]).toMatchObject({ useProvider: false })
  })

  it('keeps pending AI edit offer after draft revision change (UI stale ≠ clear; server still rejects)', () => {
    // Layering: Accept-disabled / stale badge is UI; clearing the offer here would
    // erase the evidence surface. Server reject remains a separate contract path.
    useLoopGraphStore.setState({
      document: {
        ...baseDoc,
        pendingGraphEditOffer: {
          reason: 'Propose nodes',
          createdAt: '2026-01-01T00:00:00.000Z',
          baseRevision: 0,
          proposedDraft: {
            revision: 1,
            graphPrompt: 'Ship',
            nodes: [
              {
                id: 'n1',
                title: 'Implement',
                prompt: 'Build',
                position: { x: 0, y: 0 },
              },
            ],
            edges: [],
          },
        },
      },
    })
    useLoopGraphStore.getState().updateDraft({
      revision: 1,
      graphPrompt: 'Manual edit',
      nodes: [
        {
          id: 'n_manual',
          title: 'Manual node',
          prompt: 'User typed',
          position: { x: 10, y: 10 },
        },
      ],
      edges: [],
    })
    const next = useLoopGraphStore.getState().document
    expect(next?.draft.revision).toBe(1)
    expect(next?.pendingGraphEditOffer?.baseRevision).toBe(0)
    expect(next?.draft.revision).not.toBe(next?.pendingGraphEditOffer?.baseRevision)
  })

  it('restores the previous prompt when canceling clarifications', async () => {
    const cancel = vi.fn(async () =>
      normalizeLoopGraphDocument({
        ...baseDoc,
        composerMode: 'ask',
        authoringThread: [],
        authoringTrace: { status: 'idle', steps: [] },
      }),
    )
    useLoopGraphStore.setState({
      document: {
        ...baseDoc,
        composerMode: 'ask',
        draftGoalContext: {
          goal: 'Ship login',
          constraints: [],
          doneWhen: [],
          outOfScope: [],
          openQuestions: [{ id: 'q1', question: 'Done when?' }],
          status: 'draft',
          revision: 1,
          updatedAt: '2026-01-01T00:00:00.000Z',
          sourceThreadLength: 1,
        },
        authoringThread: [
          {
            id: 'msg_user',
            role: 'user',
            content: 'Ship login with OAuth',
            timestamp: '2026-01-01T00:00:00.000Z',
          },
          {
            id: 'msg_assistant',
            role: 'assistant',
            content: 'Please answer clarifying questions',
            timestamp: '2026-01-01T00:00:01.000Z',
          },
        ],
      },
      composerDraft: '',
      composerSheet: 'context',
    })
    useWorkbenchStore.setState({
      client: { cancelLoopGoalClarification: cancel } as never,
      project: { projectId: 'proj' } as never,
    })

    await useLoopGraphStore.getState().cancelGoalClarification()

    expect(cancel).toHaveBeenCalledWith('proj', 'loop_store')
    expect(useLoopGraphStore.getState().composerDraft).toBe('Ship login with OAuth')
    expect(useLoopGraphStore.getState().composerSheet).toBe('none')
    expect(useLoopGraphStore.getState().document?.draftGoalContext).toBeUndefined()
  })

  it('explicit prompt does not clear composerDraft; one-shot mode does not persist', async () => {
    const send = vi.fn(async () =>
      normalizeLoopGraphDocument({
        ...baseDoc,
        composerMode: 'ask',
      }),
    )
    useLoopGraphStore.setState({
      document: { ...baseDoc, composerMode: 'ask', draftGoalContext: undefined },
      composerDraft: 'keep this draft',
      composerSheet: 'none',
      authoringEngine: 'rules',
      activeLoopId: 'loop_store',
    })
    useWorkbenchStore.setState({
      client: {
        sendLoopAuthoringTurn: send,
        listLoopGraphs: vi.fn(async () => []),
      } as never,
      project: { projectId: 'proj' } as never,
    })

    await useLoopGraphStore.getState().sendAuthoringTurn({
      prompt: 'one shot prompt',
      mode: 'edit',
    })

    expect(send.mock.calls[0]?.[2]).toMatchObject({
      text: 'one shot prompt',
      mode: 'edit',
      useProvider: false,
    })
    expect(useLoopGraphStore.getState().composerDraft).toBe('keep this draft')
    expect(useLoopGraphStore.getState().document?.composerMode).toBe('ask')
  })

  it('answerGoalClarification asks the provider path unless rules engine is selected', async () => {
    const answer = vi.fn(async () =>
      normalizeLoopGraphDocument({
        ...baseDoc,
        composerMode: 'ask',
      }),
    )
    useLoopGraphStore.setState({
      document: {
        ...baseDoc,
        composerMode: 'ask',
        draftGoalContext: {
          goal: 'Ship login',
          constraints: [],
          doneWhen: [],
          outOfScope: [],
          openQuestions: [{ id: 'q1', question: 'Done when?' }],
          status: 'draft',
          revision: 1,
          updatedAt: '2026-01-01T00:00:00.000Z',
          sourceThreadLength: 1,
        },
      },
      authoringEngine: 'provider',
      activeLoopId: 'loop_store',
    })
    useWorkbenchStore.setState({
      client: { answerLoopGoalClarification: answer } as never,
      project: { projectId: 'proj' } as never,
    })

    await useLoopGraphStore.getState().answerGoalClarification([
      { questionId: 'q1', answer: 'Tests pass' },
    ])
    expect(answer).toHaveBeenCalledWith(
      'proj',
      'loop_store',
      [{ questionId: 'q1', answer: 'Tests pass' }],
      { useProvider: true },
    )
  })
})
