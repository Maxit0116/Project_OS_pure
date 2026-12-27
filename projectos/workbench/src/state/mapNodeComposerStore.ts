import { create } from 'zustand'
import type { ComposerDraft } from '@contracts/index'
import { emptyComposerDraft } from '@contracts/index'
import {
  isNodeAgentArchitectureLevel,
  resolveProjectedCodeNode,
} from '../components/FunctionMap/architectureView'
import { resolveCodeNodeTarget } from '../components/FunctionMap/codeNodeInteraction'
import { useChatSessionStore } from './chatSessionStore'
import { useWorkbenchStore } from './workbenchStore'

interface MapNodeComposerState {
  open: boolean
  collapsed: boolean
  nodeId: string | null
  drafts: Record<string, ComposerDraft>
  sending: boolean
  previewFromIndex: number
  openForNode: (nodeId: string) => void
  close: () => void
  collapse: () => void
  expand: () => void
  setDraft: (nodeId: string, draft: ComposerDraft) => void
  send: () => Promise<void>
  openSessionInChat: () => Promise<void>
}

function draftFor(
  drafts: Record<string, ComposerDraft>,
  nodeId: string | null,
): ComposerDraft {
  if (!nodeId) return emptyComposerDraft()
  return drafts[nodeId] ?? emptyComposerDraft()
}

let viewRevision = 0

export const useMapNodeComposerStore = create<MapNodeComposerState>((set, get) => ({
  open: false,
  collapsed: false,
  nodeId: null,
  drafts: {},
  sending: false,
  previewFromIndex: 0,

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
    set({ sending: true, collapsed: true, previewFromIndex: messageCount })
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
        after.flowStatus === 'running'
      set((state) => ({
        drafts: accepted && state.drafts[nodeId] === drafts[nodeId]
          ? { ...state.drafts, [nodeId]: emptyComposerDraft() }
          : state.drafts,
        sending: false,
        ...(viewRevision === sendRevision
          ? { open: true, collapsed: accepted, nodeId }
          : {}),
      }))
    } catch {
      set((state) => ({
        sending: false,
        collapsed: viewRevision === sendRevision ? false : state.collapsed,
      }))
    }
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
    viewRevision += 1
    set({ open: false, collapsed: false })
  },
}))

export function mapNodeComposerDraft(
  drafts: Record<string, ComposerDraft>,
  nodeId: string | null,
): ComposerDraft {
  return draftFor(drafts, nodeId)
}
