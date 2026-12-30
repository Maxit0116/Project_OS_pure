import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import { normalizeLoopGraphDocument } from '@contracts/index'

vi.mock('../../i18n', () => ({
  useI18n: () => ({
    locale: 'en',
    ts: (key: string) => key,
  }),
}))

vi.mock('../ChatPanel/composer/useComposePromptVoice', () => ({
  useComposePromptVoice: () => ({
    voice: {
      state: {},
      isRecording: false,
      isTranscribing: false,
      dismissError: vi.fn(),
    },
    voiceLabels: {},
    dockProps: {
      isRecording: false,
      isTranscribing: false,
      labels: { start: 'start', stop: 'stop', recording: 'recording' },
      isSupported: false,
      onMicToggle: vi.fn(),
    },
    syncBaseFromExternalText: vi.fn(),
    cancelVoice: vi.fn(),
    stopVoice: vi.fn(),
  }),
}))

vi.mock('../../state/loopGraphStore', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../state/loopGraphStore')>()
  return {
    ...actual,
    useLoopGraphStore: vi.fn(),
  }
})

vi.mock('../../state/workbenchStore', () => ({
  useWorkbenchStore: (selector: (state: Record<string, unknown>) => unknown) =>
    selector({
      submitCreateAgentPrompt: vi.fn(),
      pendingWorkforceDraft: null,
      updatePendingWorkforceDraft: vi.fn(),
      confirmWorkforceDraft: vi.fn(),
      dismissWorkforceDraft: vi.fn(),
      beginCreateAgentComposer: vi.fn(),
      cancelCreateAgentComposer: vi.fn(),
    }),
}))

import { useLoopGraphStore } from '../../state/loopGraphStore'
import LoopGoalComposer from './LoopGoalComposer'

const mockedUseLoopGraphStore = vi.mocked(useLoopGraphStore)

const sampleDoc = normalizeLoopGraphDocument({
  version: '0.1.0',
  id: 'loop_ui',
  projectId: 'proj',
  title: 'UI loop',
  draft: { revision: 0, graphPrompt: '', nodes: [], edges: [] },
  approvedSpecs: [],
  instances: [],
  linkedSessionIds: [],
  createdAt: '2026-01-01T00:00:00.000Z',
  updatedAt: '2026-01-01T00:00:00.000Z',
})

function mockStore(partial: Record<string, unknown>) {
  const state = {
    document: sampleDoc,
    composerDraft: '',
    composerSheet: 'none',
    composerPromptOpen: true,
    authoringBusy: false,
    authoringEpoch: 0,
    authoringEngine: 'provider',
    authoringFocus: null,
    composerFocusNonce: 0,
    clearAuthoringFocus: vi.fn(),
    setAuthoringEngine: vi.fn(),
    setComposerDraft: vi.fn(),
    setComposerPromptOpen: vi.fn(),
    toggleComposerSheet: vi.fn(),
    setComposerMode: vi.fn(),
    sendAuthoringTurn: vi.fn(),
    cancelAuthoring: vi.fn(),
    answerGoalClarification: vi.fn(),
    cancelGoalClarification: vi.fn(),
    confirmGoalContext: vi.fn(),
    acceptGraphEditOffer: vi.fn(),
    dismissGraphEditOffer: vi.fn(),
    undoDraft: vi.fn(),
    redoDraft: vi.fn(),
    ...partial,
  }
  mockedUseLoopGraphStore.mockImplementation((selector) => selector(state as never))
}

describe('LoopGoalComposer', () => {
  it('renders focused-edit chip when authoringFocus is a node', () => {
    mockStore({
      document: {
        ...sampleDoc,
        composerMode: 'edit',
        draft: {
          ...sampleDoc.draft,
          nodes: [
            {
              id: 'n1',
              title: 'Implement',
              prompt: '',
              position: { x: 0, y: 0 },
            },
          ],
        },
      },
      authoringFocus: { type: 'node', id: 'n1' },
    })
    const html = renderToStaticMarkup(<LoopGoalComposer />)
    expect(html).toContain('data-testid="loop-authoring-focus-chip"')
    expect(html).toContain('chat.loopGraph.focusEditingNode')
    expect(html).toContain('chat.loopGraph.editNodePlaceholder')
  })

  it('renders bookmark tabs and Discuss mode chip', () => {
    mockStore({})
    const html = renderToStaticMarkup(<LoopGoalComposer />)
    expect(html).toContain('data-loop-goal-composer')
    expect(html).toContain('chat.loopGraph.modeDiscuss')
    expect(html).toContain('chat.loopGraph.agentFlowSheet')
    expect(html).toContain('chat.loopGraph.goalContextSheet')
    expect(html).toContain('role="tablist"')
    expect(html).toContain('data-testid="loop-composer-settings"')
    expect(html).not.toContain('data-testid="loop-authoring-engine"')
  })

  it('parks dock actions on the right of the bookmark row', () => {
    mockStore({})
    const html = renderToStaticMarkup(
      <LoopGoalComposer dockActions={<button type="button">Dock action</button>} />,
    )
    expect(html).toContain('data-loop-composer-dock-actions')
    expect(html).toContain('Dock action')
    expect(html).toContain('data-loop-composer-bookmark-row')
  })

  it('keeps authoring engine controls inside settings, defaulting to provider', () => {
    mockStore({})
    const closed = renderToStaticMarkup(<LoopGoalComposer />)
    expect(closed).not.toContain('chat.loopGraph.engineProvider')
    expect(closed).not.toContain('chat.loopGraph.engineRules')
  })

  it('shows only one floating sheet card at a time', () => {
    mockStore({ composerSheet: 'context' })
    const html = renderToStaticMarkup(<LoopGoalComposer />)
    expect(html).toContain('data-loop-sheet="context"')
    expect(html).toContain('data-loop-sheet-card')
    expect(html).not.toContain('data-loop-sheet="flow"')
    expect(html).toContain('chat.loopGraph.goalContextEmpty')
  })

  it('keeps sheet closed without a floating card when none selected', () => {
    mockStore({ composerSheet: 'none' })
    const html = renderToStaticMarkup(<LoopGoalComposer />)
    expect(html).not.toContain('data-loop-sheet-card')
    expect(html).not.toContain('data-loop-sheet="flow"')
    expect(html).not.toContain('data-loop-sheet="context"')
  })

  it('shows graph edit offer actions when pending', () => {
    mockStore({
      document: {
        ...sampleDoc,
        pendingGraphEditOffer: {
          reason: 'Generate a coarse draft graph?',
          createdAt: '2026-01-01T00:00:00.000Z',
        },
      },
    })
    const html = renderToStaticMarkup(<LoopGoalComposer />)
    expect(html).toContain('data-loop-graph-edit-offer')
    expect(html).toContain('chat.loopGraph.acceptGraphEdit')
    expect(html).toContain('data-loop-graph-edit-confirm-offer')
    expect(html).toContain('chat.loopGraph.graphEditConfirmOffer')
  })

  it('renders structural diff lines for AI edit offers', () => {
    mockStore({
      document: {
        ...sampleDoc,
        pendingGraphEditOffer: {
          reason: 'Add verify node',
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
              {
                id: 'n2',
                title: 'Verify',
                prompt: 'Test',
                position: { x: 0, y: 80 },
              },
            ],
            edges: [{ id: 'e1', source: 'n1', target: 'n2', kind: 'depends' }],
          },
          diff: {
            addedNodeIds: ['n2'],
            removedNodeIds: [],
            changedNodeIds: [],
            addedEdgeIds: ['e1'],
            removedEdgeIds: [],
            summaryLines: ['+1 node(s): Verify', 'edges +1/-0'],
          },
        },
      },
    })
    const html = renderToStaticMarkup(<LoopGoalComposer />)
    expect(html).toContain('data-loop-graph-edit-diff')
    expect(html).toContain('+1 node(s): Verify')
    expect(html).toContain('edges +1/-0')
    expect(html).not.toContain('data-loop-graph-edit-diff-empty')
    expect(html).not.toContain('data-loop-graph-edit-confirm-offer')
  })

  it('shows unavailable diff note when proposedDraft lacks summary lines', () => {
    mockStore({
      document: {
        ...sampleDoc,
        pendingGraphEditOffer: {
          reason: 'Tweak labels',
          createdAt: '2026-01-01T00:00:00.000Z',
          proposedDraft: {
            revision: 1,
            graphPrompt: '',
            nodes: [],
            edges: [],
          },
        },
      },
    })
    const html = renderToStaticMarkup(<LoopGoalComposer />)
    expect(html).toContain('data-loop-graph-edit-diff-empty')
    expect(html).toContain('chat.loopGraph.graphEditDiffUnavailable')
  })

  it('shows clarifications as a peer bookmark sheet when questions are pending', () => {
    mockStore({
      composerSheet: 'clarify',
      document: {
        ...sampleDoc,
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
    })
    const html = renderToStaticMarkup(<LoopGoalComposer />)
    expect(html).toContain('chat.loopGraph.clarifySheet')
    expect(html).toContain('data-loop-sheet="clarify"')
    expect(html).toContain('data-loop-goal-clarify')
    expect(html).toContain('chat.loopGraph.submitClarifications')
    expect(html).toContain('chat.loopGraph.cancelClarifications')
    expect(html).not.toContain('data-loop-sheet="flow"')
    expect(html).not.toContain('data-loop-sheet="context"')
  })

  it('hides the clarifications tab when no questions are pending', () => {
    mockStore({})
    const html = renderToStaticMarkup(<LoopGoalComposer />)
    expect(html).not.toContain('chat.loopGraph.clarifySheet')
    expect(html).not.toContain('data-loop-sheet="clarify"')
  })

  it('collapses the prompt dock by default and keeps a pull handle', () => {
    mockStore({ composerPromptOpen: false })
    const html = renderToStaticMarkup(<LoopGoalComposer />)
    expect(html).toContain('data-loop-composer-prompt="collapsed"')
    expect(html).toContain('data-testid="loop-composer-prompt-toggle"')
    expect(html).toContain('hidden')
    expect(html).toContain('data-testid="loop-composer-prompt-dock"')
  })

  it('shows the prompt dock when pulled open', () => {
    mockStore({ composerPromptOpen: true })
    const html = renderToStaticMarkup(<LoopGoalComposer />)
    expect(html).toContain('data-loop-composer-prompt="open"')
    expect(html).toContain('chat.loopGraph.composerInput')
  })

  it('gold: Discuss answer is visible in the activity/flow sheet', () => {
    mockStore({
      composerSheet: 'flow',
      document: {
        ...sampleDoc,
        composerMode: 'ask',
        authoringThread: [
          {
            id: 'msg_user',
            role: 'user',
            content: '这个流程的完成条件是什么？',
            timestamp: '2026-01-01T00:00:00.000Z',
          },
          {
            id: 'msg_assistant',
            role: 'assistant',
            content: 'Done when: 测试通过.',
            timestamp: '2026-01-01T00:00:01.000Z',
          },
        ],
      },
    })
    const html = renderToStaticMarkup(<LoopGoalComposer />)
    expect(html).toContain('data-loop-sheet="flow"')
    expect(html).toContain('data-testid="loop-authoring-thread"')
    expect(html).toContain('这个流程的完成条件是什么？')
    expect(html).toContain('Done when: 测试通过.')
  })

  it('uses rules-mode placeholder keys when the rules engine is selected', () => {
    mockStore({
      authoringEngine: 'rules',
      document: { ...sampleDoc, composerMode: 'edit' },
    })
    const html = renderToStaticMarkup(<LoopGoalComposer />)
    expect(html).toContain('chat.loopGraph.editPlaceholderRules')
    expect(html).not.toContain('chat.loopGraph.editPlaceholder"')
  })
})
