import { create } from 'zustand'
import type { ComposerDraft } from '@contracts/index'
import { emptyComposerDraft } from '@contracts/index'
import {
  isNodeAgentArchitectureLevel,
  resolveProjectedCodeNode,
} from '../components/FunctionMap/architectureView'
import { resolveCodeNodeTarget } from '../components/FunctionMap/codeNodeInteraction'
import { useChatSessionStore } from './chatSessionStore'
import { selectPendingChangesDrawerVisible } from './pendingChangesDrawer'
import { useWorkbenchStore, type ChatMode } from './workbenchStore'

export type MapNodeComposerStatusKind =
  | 'preparing'
  | 'changingCode'
  | 'needsConfirm'
  | 'answered'
  | 'sent'

export interface MapNodeTurnGateState {
  pendingRoutingConfirm: unknown
  pendingIntent: { status: string } | null
  pendingPlan: { status: string } | null
  planConfirmed: boolean
  pendingRefinement: unknown
  refinementConfirmed: boolean
  runDecisions: ReadonlyArray<{ status: string }>
  verificationCommandApproval: { status: string } | null
  chatMode: 'ask' | 'change' | 'plan' | 'debug' | 'anchored' | 'deeptalk'
  generatedDiff: { files: unknown[] } | null
  activeRunId: string | null
  pendingChangesDrawerDismissedRunId: string | null
  applyResult: { applied: boolean; backupId?: string } | null
  settings: { execution: { changeExecutionPolicy: 'review_first' | 'automatic' } } | null
}

interface MapNodeComposerState {
  open: boolean
  collapsed: boolean
  nodeId: string | null
  drafts: Record<string, ComposerDraft>
  sending: boolean
  previewFromIndex: number
  /** True after this composer submitted a turn, until close. */
  mapTurnActive: boolean
  revealedDiffRunId: string | null
  openForNode: (nodeId: string) => void
  close: () => void
  collapse: () => void
  expand: () => void
  setDraft: (nodeId: string, draft: ComposerDraft) => void
  send: () => Promise<void>
  openSessionInChat: () => Promise<void>
  syncMapTurnConfirmation: () => Promise<void>
  revealDiffInChat: () => Promise<void>
}

function draftFor(
  drafts: Record<string, ComposerDraft>,
  nodeId: string | null,
): ComposerDraft {
  if (!nodeId) return emptyComposerDraft()
  return drafts[nodeId] ?? emptyComposerDraft()
}

function hasPendingRunDecision(
  decisions: ReadonlyArray<{ status: string }> | undefined,
): boolean {
  return Boolean(
    decisions?.some((item) => item.status === 'pending' || item.status === 'submitting'),
  )
}

/** Gates the map composer can finish without leaving Function Map. */
export function mapNodeTurnHasMapConfirmableGate(
  state: Pick<
    MapNodeTurnGateState,
    | 'pendingRoutingConfirm'
    | 'pendingIntent'
    | 'pendingPlan'
    | 'planConfirmed'
    | 'pendingRefinement'
    | 'refinementConfirmed'
    | 'runDecisions'
    | 'verificationCommandApproval'
  >,
): boolean {
  if (state.pendingRoutingConfirm) return true
  if (state.pendingIntent?.status === 'draft') return true
  if (state.pendingPlan && !state.planConfirmed) return true
  if (state.pendingRefinement && !state.refinementConfirmed) return true
  if (hasPendingRunDecision(state.runDecisions)) return true
  if (state.verificationCommandApproval?.status === 'approval_required') return true
  return false
}

/**
 * Diff review lives on the Chat Pending Changes drawer.
 * Chat selector requires chatMode === 'change'; a map Implement turn can leave
 * chatMode on ask/plan while a reviewable diff is already present.
 */
export function mapNodeTurnHasDiffReview(state: MapNodeTurnGateState): boolean {
  if (selectPendingChangesDrawerVisible(state)) return true
  if (!state.activeRunId) return false
  if (state.activeRunId === state.pendingChangesDrawerDismissedRunId) return false
  if (state.applyResult?.applied) return false
  return Boolean(state.generatedDiff && state.generatedDiff.files.length > 0)
}

export function mapNodeTurnNeedsConfirmation(state: MapNodeTurnGateState): boolean {
  return mapNodeTurnHasMapConfirmableGate(state) || mapNodeTurnHasDiffReview(state)
}

/** Chat shows Intent / Plan cards when chatMode matches the pending gate. */
export function chatModeForMapTurn(state: MapNodeTurnGateState): ChatMode | null {
  if (mapNodeTurnHasDiffReview(state)) return 'change'
  if (state.pendingPlan && !state.planConfirmed) return 'plan'
  if (mapNodeTurnHasMapConfirmableGate(state)) return 'change'
  return null
}

export function resolveMapNodeComposerStatus(input: {
  sending: boolean
  refineLoading: boolean
  flowStatus: string
  lastAssistant: string
  needsConfirm: boolean
}): MapNodeComposerStatusKind {
  if (input.sending || input.refineLoading) return 'preparing'
  if (input.needsConfirm) return 'needsConfirm'
  if (input.flowStatus === 'running') return 'changingCode'
  if (input.lastAssistant.trim()) return 'answered'
  return 'sent'
}

export function mapNodeTurnGateFromWorkbench(
  state: MapNodeTurnGateState = useWorkbenchStore.getState(),
): MapNodeTurnGateState {
  return {
    pendingRoutingConfirm: state.pendingRoutingConfirm,
    pendingIntent: state.pendingIntent,
    pendingPlan: state.pendingPlan,
    planConfirmed: state.planConfirmed,
    pendingRefinement: state.pendingRefinement,
    refinementConfirmed: state.refinementConfirmed,
    runDecisions: state.runDecisions,
    verificationCommandApproval: state.verificationCommandApproval,
    chatMode: state.chatMode,
    generatedDiff: state.generatedDiff,
    activeRunId: state.activeRunId,
    pendingChangesDrawerDismissedRunId: state.pendingChangesDrawerDismissedRunId,
    applyResult: state.applyResult,
    settings: state.settings,
  }
}

let viewRevision = 0

export const useMapNodeComposerStore = create<MapNodeComposerState>((set, get) => ({
  open: false,
  collapsed: false,
  nodeId: null,
  drafts: {},
  sending: false,
  previewFromIndex: 0,
  mapTurnActive: false,
  revealedDiffRunId: null,

  openForNode: (nodeId) => {
    viewRevision += 1
    set({
      open: true,
      collapsed: false,
      nodeId,
    })
  },

  close: () => {
    viewRevision += 1
    set({
      open: false,
      collapsed: false,
      nodeId: null,
      previewFromIndex: 0,
      mapTurnActive: false,
      revealedDiffRunId: null,
    })
  },

  collapse: () => {
    if (!get().open) return
    set({ collapsed: true })
  },

  expand: () => {
    if (!get().open) return
    set({ collapsed: false })
  },

  setDraft: (nodeId, draft) => {
    set((state) => ({
      drafts: { ...state.drafts, [nodeId]: draft },
    }))
  },

  send: async () => {
    const { nodeId, drafts, sending } = get()
    if (!nodeId || sending) return
    const draft = draftFor(drafts, nodeId)
    if (!draft.text.trim()) return

    const workbench = useWorkbenchStore.getState()
    const messageCount = workbench.messages.length
    const sendRevision = viewRevision
    set({
      sending: true,
      collapsed: true,
      previewFromIndex: messageCount,
      mapTurnActive: true,
    })
    workbench.setLeftPanelOpen(false)

    try {
      await workbench.selectNode(nodeId)
      await workbench.sendPrompt(draft, {
        revealChat: false,
        preserveComposerDraft: true,
      })
      const after = useWorkbenchStore.getState()
      const accepted =
        after.messages.length > messageCount ||
        after.refineLoading ||
        Boolean(after.pendingIntent) ||
        Boolean(after.pendingRoutingConfirm) ||
        Boolean(after.pendingPlan) ||
        Boolean(after.pendingRefinement) ||
        after.flowStatus === 'running'
      const needsConfirm = mapNodeTurnNeedsConfirmation(mapNodeTurnGateFromWorkbench(after))
      set((state) => ({
        drafts: accepted && state.drafts[nodeId] === drafts[nodeId]
          ? { ...state.drafts, [nodeId]: emptyComposerDraft() }
          : state.drafts,
        sending: false,
        ...(viewRevision === sendRevision
          ? { open: true, collapsed: accepted && !needsConfirm, nodeId }
          : {}),
      }))
      if (viewRevision === sendRevision) {
        await get().syncMapTurnConfirmation()
      }
    } catch {
      set((state) => ({
        sending: false,
        collapsed: viewRevision === sendRevision ? false : state.collapsed,
      }))
    }
  },

  syncMapTurnConfirmation: async () => {
    if (!get().mapTurnActive) return
    const gate = mapNodeTurnGateFromWorkbench()
    if (mapNodeTurnHasMapConfirmableGate(gate) && get().open) {
      set({ collapsed: false })
    }
    if (mapNodeTurnHasDiffReview(gate)) {
      const runId = gate.activeRunId
      if (runId && get().revealedDiffRunId === runId) return
      await get().revealDiffInChat()
      if (runId) set({ revealedDiffRunId: runId })
    }
  },

  revealDiffInChat: async () => {
    const workbench = useWorkbenchStore.getState()
    if (workbench.chatMode !== 'change') {
      useWorkbenchStore.setState({ chatMode: 'change' })
    }
    workbench.setRightPanelTab('chat')
    workbench.setRightPanelOpen(true)
    workbench.setPendingChangesDrawerExpanded(true)
    const sessionId = useChatSessionStore.getState().activeSessionId
    if (sessionId) {
      const opened = await useChatSessionStore.getState().openSessionAtPendingConfirmation(sessionId)
      if (opened) return
    }
    useChatSessionStore.setState((state) => ({
      pendingRevealConfirmTarget: { kind: 'diff', id: 'diff' },
      pendingRevealConfirmNonce: state.pendingRevealConfirmNonce + 1,
    }))
  },

  openSessionInChat: async () => {
    const nodeId = get().nodeId ?? useWorkbenchStore.getState().selectedNodeId
    if (!nodeId) return
    const workbench = useWorkbenchStore.getState()
    const draft = draftFor(get().drafts, nodeId)
    if (draft.text.trim() || draft.attachments.length > 0) {
      workbench.setComposerDraft(draft)
    }

    const graphNode = workbench.graph?.nodes.find((node) => node.id === nodeId)
    if (graphNode && isNodeAgentArchitectureLevel(graphNode.level)) {
      await workbench.openNodeAgentChat(nodeId)
    } else {
      const projected = resolveProjectedCodeNode(workbench.graph?.fileIndex, nodeId)
      const codeTarget = resolveCodeNodeTarget(graphNode)
      if (projected) {
        await workbench.openFileAgentChat(projected.filePath, projected.nodeId)
      } else if (codeTarget) {
        await workbench.openFileAgentChat(codeTarget.filePath, codeTarget.parentNodeId)
      } else {
        await workbench.selectNode(nodeId)
        workbench.setRightPanelOpen(true)
        useWorkbenchStore.setState({ rightPanelTab: 'chat', chatMode: 'ask' })
      }
    }

    const sessionId = useChatSessionStore.getState().activeSessionId
    if (sessionId) {
      await useChatSessionStore.getState().openSessionAtMessage(sessionId)
    } else {
      workbench.setRightPanelOpen(true)
    }
    const pendingMode = chatModeForMapTurn(mapNodeTurnGateFromWorkbench())
    if (pendingMode) {
      useWorkbenchStore.setState({ chatMode: pendingMode, rightPanelTab: 'chat' })
      workbench.setRightPanelOpen(true)
    }
    viewRevision += 1
    set({ open: false, collapsed: false, mapTurnActive: false, revealedDiffRunId: null })
  },
}))

export function mapNodeComposerDraft(
  drafts: Record<string, ComposerDraft>,
  nodeId: string | null,
): ComposerDraft {
  return draftFor(drafts, nodeId)
}
