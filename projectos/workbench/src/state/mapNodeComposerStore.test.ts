import { afterEach, describe, expect, it, vi } from 'vitest'
import { emptyComposerDraft, type ImplementationPlan, type RequestIntent } from '@contracts/index'
import { useChatSessionStore } from './chatSessionStore'
import { useWorkbenchStore } from './workbenchStore'
import {
  chatModeForMapTurn,
  mapNodeTurnHasDiffReview,
  mapNodeTurnHasMapConfirmableGate,
  mapNodeTurnNeedsConfirmation,
  resolveMapNodeComposerStatus,
  useMapNodeComposerStore,
  type MapNodeTurnGateState,
} from './mapNodeComposerStore'

const loginIntent: RequestIntent = {
  version: '0.1.0',
  id: 'intent_login',
  projectId: 'project',
  rawRequest: '给登录加上失败提示',
  goal: 'Add a login failure hint',
  kind: 'change',
  entryNodeId: 'feat_login',
  touches: [
    {
      nodeId: 'feat_login',
      reason: 'Adds an error hint',
      allow: { editExisting: true, addParts: false, deletePartIds: [] },
    },
  ],
  structuralEffects: [],
  assumptions: [],
  outOfScope: [],
  acceptance: ['A failed login shows a hint.'],
  questions: [{ id: 'q1', text: 'Which error copy?' }],
  executorSelection: { kind: 'model', modelProfileId: 'model_1' },
  baseGraphHash: 'sha256:graph',
  revision: 1,
  status: 'draft',
}

function loginPlan(status: ImplementationPlan['status']): ImplementationPlan {
  return {
    version: '0.1.0',
    id: 'plan_login',
    projectId: 'project',
    scope: { kind: 'node', nodeId: 'feat_login' },
    objective: 'Add a login failure hint',
    steps: [],
    todos: [],
    ambiguities: [],
    rationale: 'Need a visible failure hint on login.',
    status,
    createdAt: '2026-12-26T00:00:00.000Z',
    updatedAt: '2026-12-26T00:00:00.000Z',
  }
}

const idleGate: MapNodeTurnGateState = {
  pendingRoutingConfirm: null,
  pendingIntent: null,
  pendingPlan: null,
  planConfirmed: false,
  pendingRefinement: null,
  refinementConfirmed: false,
  runDecisions: [],
  verificationCommandApproval: null,
  chatMode: 'ask',
  generatedDiff: null,
  activeRunId: null,
  pendingChangesDrawerDismissedRunId: null,
  applyResult: null,
  settings: null,
}

afterEach(() => {
  useMapNodeComposerStore.setState({
    open: false,
    collapsed: false,
    nodeId: null,
    drafts: {},
    sending: false,
    previewFromIndex: 0,
    mapTurnActive: false,
    revealedDiffRunId: null,
  })
  useWorkbenchStore.setState({
    leftPanelOpen: true,
    rightPanelOpen: false,
    selectedNodeId: null,
    messages: [],
    composerDraft: emptyComposerDraft(),
    pendingIntent: null,
    pendingRoutingConfirm: null,
    pendingPlan: null,
    planConfirmed: false,
    pendingRefinement: null,
    refinementConfirmed: false,
    runDecisions: [],
    verificationCommandApproval: null,
    generatedDiff: null,
    activeRunId: null,
    applyResult: null,
    refineLoading: false,
    flowStatus: 'idle',
    chatMode: 'change',
  })
  useChatSessionStore.setState({
    pendingRevealConfirmTarget: null,
    pendingRevealConfirmNonce: 0,
    activeSessionId: null,
  })
})

describe('mapNodeComposerStore', () => {
  it('opens on a node and keeps per-node drafts', () => {
    useMapNodeComposerStore.getState().openForNode('feat_login')
    useMapNodeComposerStore.getState().setDraft('feat_login', emptyComposerDraft('Add Google login'))
    useMapNodeComposerStore.getState().openForNode('feat_home')

    expect(useMapNodeComposerStore.getState()).toMatchObject({
      open: true,
      collapsed: false,
      nodeId: 'feat_home',
    })
    expect(useMapNodeComposerStore.getState().drafts.feat_login?.text).toBe('Add Google login')
  })

  it('restores each node draft after dismissing and reopening the composer', () => {
    const store = useMapNodeComposerStore.getState()
    store.openForNode('feat_login')
    store.setDraft('feat_login', emptyComposerDraft('登录草稿\n第二行'))
    store.close()

    expect(useMapNodeComposerStore.getState().open).toBe(false)
    store.openForNode('feat_home')
    expect(useMapNodeComposerStore.getState().drafts.feat_home).toBeUndefined()
    store.setDraft('feat_home', emptyComposerDraft('首页草稿'))
    store.close()

    store.openForNode('feat_login')
    expect(useMapNodeComposerStore.getState().drafts.feat_login?.text).toBe('登录草稿\n第二行')
    store.setDraft('feat_login', emptyComposerDraft())
    store.close()
    store.openForNode('feat_login')
    expect(useMapNodeComposerStore.getState().drafts.feat_login?.text).toBe('')
    expect(useMapNodeComposerStore.getState().drafts.feat_home?.text).toBe('首页草稿')
  })

  it.each(['close', 'switch'])('keeps the current view when sending finishes after %s', async (action) => {
    let finish!: () => void
    const pending = new Promise<void>((resolve) => { finish = resolve })
    const sendPrompt = vi.fn(async () => {
      await pending
      useWorkbenchStore.setState({ refineLoading: true })
    })
    useWorkbenchStore.setState({
      sendPrompt,
      selectNode: vi.fn(async () => undefined),
      messages: [],
      refineLoading: false,
    })
    const store = useMapNodeComposerStore.getState()
    store.openForNode('feat_login')
    store.setDraft('feat_login', emptyComposerDraft('发送内容'))
    const sending = store.send()
    await vi.waitFor(() => expect(sendPrompt).toHaveBeenCalled())

    if (action === 'close') store.close()
    else store.openForNode('feat_home')
    finish()
    await sending

    expect(useMapNodeComposerStore.getState()).toMatchObject({
      open: action === 'switch',
      nodeId: action === 'switch' ? 'feat_home' : null,
      sending: false,
    })
    expect(useMapNodeComposerStore.getState().drafts.feat_login?.text).toBe('')
    useWorkbenchStore.setState({ refineLoading: false })
  })

  it('sends a simple answered Ask without opening AI Chat and preserves the Chat draft', async () => {
    const sendPrompt = vi.fn(async () => {
      useWorkbenchStore.setState({
        messages: [
          {
            id: 'm1',
            role: 'user',
            content: '这个节点做什么？',
            timestamp: '2026-12-26T00:00:00.000Z',
          },
          {
            id: 'm2',
            role: 'assistant',
            content: 'Login collects credentials and starts a session.',
            timestamp: '2026-12-26T00:00:01.000Z',
          },
        ],
        refineLoading: false,
      })
    })
    const selectNode = vi.fn(async () => undefined)
    useWorkbenchStore.setState({
      sendPrompt,
      selectNode,
      leftPanelOpen: true,
      rightPanelOpen: false,
      messages: [],
      composerDraft: emptyComposerDraft('keep chat draft'),
    })
    useMapNodeComposerStore.getState().openForNode('feat_login')
    useMapNodeComposerStore.getState().setDraft('feat_login', emptyComposerDraft('这个节点做什么？'))

    await useMapNodeComposerStore.getState().send()

    expect(selectNode).toHaveBeenCalledWith('feat_login')
    expect(sendPrompt).toHaveBeenCalledWith(
      expect.objectContaining({ text: '这个节点做什么？' }),
      { revealChat: false, preserveComposerDraft: true },
    )
    expect(useWorkbenchStore.getState().leftPanelOpen).toBe(false)
    expect(useWorkbenchStore.getState().rightPanelOpen).toBe(false)
    expect(useWorkbenchStore.getState().composerDraft.text).toBe('keep chat draft')
    expect(useMapNodeComposerStore.getState()).toMatchObject({
      open: true,
      collapsed: true,
      nodeId: 'feat_login',
      mapTurnActive: true,
    })
  })

  it.each([
    {
      name: 'routing confirm',
      patch: {
        pendingRoutingConfirm: {
          prompt: '给登录加上失败提示',
          draft: emptyComposerDraft('给登录加上失败提示'),
          reasons: ['ambiguous'],
        },
      },
    },
    {
      name: 'intent with questions',
      patch: {
        pendingIntent: loginIntent,
      },
    },
    {
      name: 'plan needs clarification',
      patch: {
        pendingPlan: loginPlan('needs_clarification'),
        planConfirmed: false,
      },
    },
    {
      name: 'ready plan card',
      patch: {
        pendingPlan: loginPlan('ready'),
        planConfirmed: false,
      },
    },
  ])('keeps the map composer expanded for $name and does not hunt in a closed Chat', async ({ patch }) => {
    const sendPrompt = vi.fn(async () => {
      useWorkbenchStore.setState({
        messages: [
          {
            id: 'm1',
            role: 'user',
            content: '给登录加上失败提示',
            timestamp: '2026-12-26T00:00:00.000Z',
          },
        ],
        refineLoading: false,
        ...patch,
      })
    })
    useWorkbenchStore.setState({
      sendPrompt,
      selectNode: vi.fn(async () => undefined),
      leftPanelOpen: true,
      rightPanelOpen: false,
      messages: [],
      composerDraft: emptyComposerDraft('keep chat draft'),
    })
    useMapNodeComposerStore.getState().openForNode('feat_login')
    useMapNodeComposerStore.getState().setDraft(
      'feat_login',
      emptyComposerDraft('给登录加上失败提示'),
    )

    await useMapNodeComposerStore.getState().send()

    expect(sendPrompt).toHaveBeenCalledWith(
      expect.objectContaining({ text: '给登录加上失败提示' }),
      { revealChat: false, preserveComposerDraft: true },
    )
    expect(useWorkbenchStore.getState().composerDraft.text).toBe('keep chat draft')
    expect(useWorkbenchStore.getState().rightPanelOpen).toBe(false)
    expect(useMapNodeComposerStore.getState()).toMatchObject({
      open: true,
      collapsed: false,
      nodeId: 'feat_login',
    })
  })

  it('opens Chat and focuses Diff review when a map turn produces a reviewable diff', async () => {
    const sendPrompt = vi.fn(async () => {
      useWorkbenchStore.setState({
        messages: [
          {
            id: 'm1',
            role: 'user',
            content: '给登录加上失败提示',
            timestamp: '2026-12-26T00:00:00.000Z',
          },
        ],
        chatMode: 'ask',
        activeRunId: 'run_login',
        generatedDiff: {
          runId: 'run_login',
          summary: 'Login hint',
          files: [{ path: 'src/login.ts', changeType: 'modify' }],
        },
        applyResult: null,
        pendingChangesDrawerDismissedRunId: null,
      })
    })
    useWorkbenchStore.setState({
      sendPrompt,
      selectNode: vi.fn(async () => undefined),
      setRightPanelOpen: (open: boolean) => useWorkbenchStore.setState({ rightPanelOpen: open }),
      setRightPanelTab: (tab) => useWorkbenchStore.setState({ rightPanelTab: tab }),
      setPendingChangesDrawerExpanded: (expanded: boolean) =>
        useWorkbenchStore.setState({ pendingChangesDrawerExpanded: expanded }),
      leftPanelOpen: true,
      rightPanelOpen: false,
      messages: [],
      composerDraft: emptyComposerDraft('keep chat draft'),
      chatMode: 'ask',
    })
    useChatSessionStore.setState({ activeSessionId: null })
    useMapNodeComposerStore.getState().openForNode('feat_login')
    useMapNodeComposerStore.getState().setDraft(
      'feat_login',
      emptyComposerDraft('给登录加上失败提示'),
    )

    await useMapNodeComposerStore.getState().send()

    expect(useWorkbenchStore.getState().composerDraft.text).toBe('keep chat draft')
    expect(useWorkbenchStore.getState().rightPanelOpen).toBe(true)
    expect(useWorkbenchStore.getState().chatMode).toBe('change')
    expect(useChatSessionStore.getState().pendingRevealConfirmTarget).toEqual({
      kind: 'diff',
      id: 'diff',
    })
    expect(useMapNodeComposerStore.getState()).toMatchObject({
      open: true,
      collapsed: false,
      revealedDiffRunId: 'run_login',
    })
  })

  it('opens Chat in Change mode so a pending intent card stays visible', async () => {
    useWorkbenchStore.setState({
      selectNode: vi.fn(async () => undefined),
      openNodeAgentChat: vi.fn(async () => {
        useWorkbenchStore.setState({ chatMode: 'ask', rightPanelOpen: true, rightPanelTab: 'chat' })
      }),
      openFileAgentChat: vi.fn(async () => undefined),
      graph: {
        nodes: [{ id: 'feat_login', name: 'Login', level: 'component' }],
      } as never,
      pendingIntent: loginIntent,
      chatMode: 'ask',
      rightPanelOpen: false,
    })
    useMapNodeComposerStore.getState().openForNode('feat_login')
    useMapNodeComposerStore.setState({ mapTurnActive: true })

    await useMapNodeComposerStore.getState().openSessionInChat()

    expect(useWorkbenchStore.getState().chatMode).toBe('change')
    expect(useWorkbenchStore.getState().rightPanelOpen).toBe(true)
  })
})

describe('map node turn confirmation gates', () => {
  it('treats routing, questioned intent, plan, and diff as confirmation', () => {
    expect(mapNodeTurnHasMapConfirmableGate(idleGate)).toBe(false)
    expect(mapNodeTurnNeedsConfirmation(idleGate)).toBe(false)
    expect(
      mapNodeTurnHasMapConfirmableGate({
        ...idleGate,
        pendingRoutingConfirm: { prompt: 'x' },
      }),
    ).toBe(true)
    expect(
      mapNodeTurnHasMapConfirmableGate({
        ...idleGate,
        pendingIntent: { status: 'draft' },
      }),
    ).toBe(true)
    expect(
      mapNodeTurnHasMapConfirmableGate({
        ...idleGate,
        pendingPlan: { status: 'needs_clarification' },
      }),
    ).toBe(true)
    expect(
      mapNodeTurnHasDiffReview({
        ...idleGate,
        chatMode: 'ask',
        activeRunId: 'run_1',
        generatedDiff: { files: [{ path: 'a.ts' }] },
      }),
    ).toBe(true)
  })

  it('picks the Chat mode that can show the pending confirmation card', () => {
    expect(chatModeForMapTurn(idleGate)).toBeNull()
    expect(
      chatModeForMapTurn({
        ...idleGate,
        pendingIntent: { status: 'draft' },
      }),
    ).toBe('change')
    expect(
      chatModeForMapTurn({
        ...idleGate,
        pendingPlan: { status: 'ready' },
        planConfirmed: false,
      }),
    ).toBe('plan')
  })

  it('distinguishes answered, needs confirm, and changing code', () => {
    expect(
      resolveMapNodeComposerStatus({
        sending: false,
        refineLoading: false,
        flowStatus: 'idle',
        lastAssistant: 'Login starts a session.',
        needsConfirm: false,
      }),
    ).toBe('answered')
    expect(
      resolveMapNodeComposerStatus({
        sending: false,
        refineLoading: false,
        flowStatus: 'idle',
        lastAssistant: '',
        needsConfirm: true,
      }),
    ).toBe('needsConfirm')
    expect(
      resolveMapNodeComposerStatus({
        sending: false,
        refineLoading: false,
        flowStatus: 'running',
        lastAssistant: '',
        needsConfirm: false,
      }),
    ).toBe('changingCode')
  })
})
