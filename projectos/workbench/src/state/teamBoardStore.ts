import { create } from 'zustand'
import {
  TeamBoardDocumentSchema,
  emptyTeamBoardDocument,
  type BoardCard,
  type BoardCardPriority,
  type BoardCardStatus,
  type BoardDigestCandidate,
  type BoardDigestProposal,
  type BoardDigestScheduleConfig,
  type BoardInsightCategory,
  type ChatDigestMessageInput,
  type ChatDigestThreadInput,
  type TeamBoardDocument,
} from '@contracts/index'
import {
  applyProposalApproval,
  buildCardAiContextPrompt,
  dismissProposal,
  expireStaleProposals,
  makeBoardId,
  runHeuristicDigestPipeline,
  type NearbyChatMessage,
} from '../../../services/reminder-graph/chat-digest.js'
import {
  SELF_PERSON_ID,
  agentById,
  displayNameForParticipant,
  personById,
} from '../notifications/collaborationDirectory'
import { useCollaborationChatStore } from './collaborationChatStore'
import { useNotificationCenterStore } from './notificationCenterStore'
import { useReminderGraphStore } from './reminderGraphStore'
import { useWorkbenchStore } from './workbenchStore'
import {
  reminderGraphSampleEnabled,
  useReminderGraphSampleStore,
} from '../components/ReminderGraph/sample/reminderGraphSampleStore'

function reminderSampleEnabled(): boolean {
  return reminderGraphSampleEnabled()
}

const STORAGE_PREFIX = 'projectos_team_board_v1_'

export type BoardTimeRange = 'today' | '7d' | 'all'
export type BoardGroupBy = 'topic' | 'stage'

function storageKey(projectId: string | null | undefined): string {
  return `${STORAGE_PREFIX}${projectId || 'default'}`
}

function loadLocalBoard(projectId: string | null | undefined): TeamBoardDocument {
  if (typeof localStorage === 'undefined') return emptyTeamBoardDocument()
  try {
    const raw = localStorage.getItem(storageKey(projectId))
    if (!raw) return emptyTeamBoardDocument()
    return TeamBoardDocumentSchema.parse(JSON.parse(raw))
  } catch {
    return emptyTeamBoardDocument()
  }
}

function saveLocalBoard(
  projectId: string | null | undefined,
  document: TeamBoardDocument,
): void {
  if (typeof localStorage === 'undefined') return
  try {
    localStorage.setItem(storageKey(projectId), JSON.stringify(document))
  } catch {
    /* ignore quota */
  }
}

function projectClient() {
  const { client, project } = useWorkbenchStore.getState()
  if (!client || !project) return null
  return { client, projectId: project.projectId }
}

function buildDigestInputs(): {
  threads: ChatDigestThreadInput[]
  messages: ChatDigestMessageInput[]
} {
  const chat = useCollaborationChatStore.getState()
  const threads: ChatDigestThreadInput[] = chat.threads.map((thread) => {
    const participantNames: Record<string, string> = {}
    const humanMemberIds: string[] = []
    for (const id of thread.memberIds) {
      participantNames[id] = displayNameForParticipant(id)
      const person = personById(id)
      const isAgent = Boolean(person?.isAgent || agentById(id))
      if (!isAgent) humanMemberIds.push(id)
    }
    return {
      id: thread.id,
      kind: thread.kind,
      title: thread.title,
      repoKey: thread.repoKey,
      isAgentThread: Boolean(thread.agentId),
      memberIds: thread.memberIds,
      humanMemberIds,
      participantNames,
    }
  })

  const messages: ChatDigestMessageInput[] = chat.messages.map((msg) => ({
    id: msg.id,
    threadId: msg.threadId,
    authorId: msg.authorId,
    authorName:
      msg.authorId === 'system' ? 'System' : displayNameForParticipant(msg.authorId),
    body: msg.body,
    createdAt: msg.createdAt,
    kind: msg.kind ?? 'text',
  }))

  return { threads, messages }
}

function deliverNewProposals(proposals: BoardDigestProposal[], silent = false) {
  if (proposals.length === 0) return
  const chat = useCollaborationChatStore.getState()
  const notifications = useNotificationCenterStore.getState()
  for (const proposal of proposals) {
    const count = proposal.candidates.length
    chat.appendProposalMessage({
      threadId: proposal.threadId,
      proposalId: proposal.id,
      title: `Daily digest · ${count} item${count === 1 ? '' : 's'}`,
      body: proposal.candidates
        .slice(0, 3)
        .map((c) => `• ${c.title}`)
        .join('\n'),
    })
    notifications.pushNotification({
      kind: 'decision',
      title: `Review digest from ${proposal.threadTitle}`,
      body: `${count} insight${count === 1 ? '' : 's'} ready to publish to Team Board.`,
      destination: 'reminder',
      actionRequired: true,
      urgency: 1,
      valueDensity: 2,
      ...(silent ? { silent: true } : {}),
    })
  }
}

async function persistDocument(document: TeamBoardDocument): Promise<TeamBoardDocument> {
  if (reminderSampleEnabled()) return document
  const ctx = projectClient()
  saveLocalBoard(ctx?.projectId, document)
  if (!ctx) return document
  try {
    return await ctx.client.saveTeamBoard(ctx.projectId, document)
  } catch {
    return document
  }
}

interface TeamBoardStore {
  document: TeamBoardDocument
  loadedProjectId: string | null
  busy: boolean
  digesting: boolean
  error: string | null
  selectedCardId: string | null
  groupBy: BoardGroupBy
  categoryFilter: BoardInsightCategory | 'all'
  timeRange: BoardTimeRange
  repoFilter: string | 'all'
  searchQuery: string
  settingsOpen: boolean
  pendingDrawerOpen: boolean

  setSelectedCardId: (id: string | null) => void
  setGroupBy: (groupBy: BoardGroupBy) => void
  setCategoryFilter: (category: BoardInsightCategory | 'all') => void
  setTimeRange: (range: BoardTimeRange) => void
  setRepoFilter: (repo: string | 'all') => void
  setSearchQuery: (query: string) => void
  setSettingsOpen: (open: boolean) => void
  setPendingDrawerOpen: (open: boolean) => void
  clear: () => void
  loadForWorkspace: () => Promise<void>
  runDigestNow: (options?: {
    source?: 'manual' | 'scheduled'
    onlyThreadId?: string
    nowMs?: number
  }) => Promise<BoardDigestProposal[]>
  updateSchedule: (patch: Partial<BoardDigestScheduleConfig>) => Promise<void>
  setThreadCaptureEnabled: (threadId: string, enabled: boolean) => Promise<void>
  toggleCandidate: (proposalId: string, candidateId: string) => Promise<void>
  updateCandidate: (
    proposalId: string,
    candidateId: string,
    patch: Partial<
      Pick<
        BoardDigestCandidate,
        'title' | 'summary' | 'category' | 'priority' | 'selected' | 'mergeTargetCardId' | 'mergeTargetTitle'
      >
    >,
  ) => Promise<void>
  setProposalPrivacy: (
    proposalId: string,
    patch: Partial<Pick<BoardDigestProposal, 'hideExcerpts' | 'anonymousSource'>>,
  ) => Promise<void>
  approveProposal: (
    proposalId: string,
    options?: { approverId?: string; forcePublish?: boolean },
  ) => Promise<boolean>
  dismissProposal: (proposalId: string) => Promise<void>
  moveCard: (cardId: string, status: BoardCardStatus) => Promise<void>
  updateCard: (
    cardId: string,
    patch: Partial<
      Pick<
        BoardCard,
        'title' | 'summary' | 'why' | 'impact' | 'nextStep' | 'category' | 'priority' | 'status'
      >
    >,
  ) => Promise<void>
  addComment: (cardId: string, body: string, mentions?: string[]) => Promise<void>
  togglePinComment: (cardId: string, commentId: string) => Promise<void>
  deleteComment: (cardId: string, commentId: string) => Promise<void>
  askAiAboutCard: (cardId: string, question?: string) => Promise<void>
  archiveCard: (cardId: string) => Promise<void>
  promoteCardToTimeline: (cardId: string) => Promise<void>
  discussCard: (cardId: string) => void
  openProposalInChat: (proposalId: string) => void
}

export const useTeamBoardStore = create<TeamBoardStore>((set, get) => ({
  document: loadLocalBoard(null),
  loadedProjectId: null,
  busy: false,
  digesting: false,
  error: null,
  selectedCardId: null,
  groupBy: 'topic',
  categoryFilter: 'all',
  timeRange: 'all',
  repoFilter: 'all',
  searchQuery: '',
  settingsOpen: false,
  pendingDrawerOpen: false,

  setSelectedCardId: (selectedCardId) => set({ selectedCardId }),
  setGroupBy: (groupBy) => set({ groupBy }),
  setCategoryFilter: (categoryFilter) => set({ categoryFilter }),
  setTimeRange: (timeRange) => set({ timeRange }),
  setRepoFilter: (repoFilter) => set({ repoFilter }),
  setSearchQuery: (searchQuery) => set({ searchQuery }),
  setSettingsOpen: (settingsOpen) => set({ settingsOpen }),
  setPendingDrawerOpen: (pendingDrawerOpen) => set({ pendingDrawerOpen }),

  clear: () =>
    set({
      loadedProjectId: null,
      selectedCardId: null,
      error: null,
      settingsOpen: false,
      pendingDrawerOpen: false,
    }),

  loadForWorkspace: async () => {
    if (reminderSampleEnabled()) {
      useTeamBoardStore.setState({
        document: useReminderGraphSampleStore.getState().snapshot.board,
        busy: false,
        error: null,
      })
      return
    }
    const ctx = projectClient()
    const projectId = ctx?.projectId ?? null
    set({ busy: true, error: null })
    let doc = loadLocalBoard(projectId)
    if (ctx) {
      try {
        doc = await ctx.client.getTeamBoard(ctx.projectId)
      } catch {
        /* keep local fallback */
      }
    }
    const expired = expireStaleProposals(doc)
    const finalDoc = expired.document
    saveLocalBoard(projectId, finalDoc)
    if (expired.expiredCount > 0 && ctx) {
      void persistDocument(finalDoc)
    }
    set({ document: finalDoc, loadedProjectId: projectId, busy: false })
  },

  runDigestNow: async (options) => {
    if (get().digesting) return []
    const source = options?.source ?? 'manual'
    const nowMs = options?.nowMs ?? Date.now()
    const ctx = projectClient()
    set({ digesting: true, error: null })
    try {
      const { threads, messages } = buildDigestInputs()
      const currentDoc = get().document
      let result
      if (ctx) {
        try {
          result = await ctx.client.runChatBoardDigest(ctx.projectId, {
            source,
            threads,
            messages,
            document: currentDoc,
            nowMs,
            onlyThreadId: options?.onlyThreadId,
          })
        } catch {
          result = runHeuristicDigestPipeline({
            document: currentDoc,
            threads,
            messages,
            source,
            nowMs,
            onlyThreadId: options?.onlyThreadId,
          })
        }
      } else {
        result = runHeuristicDigestPipeline({
          document: currentDoc,
          threads,
          messages,
          source,
          nowMs,
          onlyThreadId: options?.onlyThreadId,
        })
      }

      saveLocalBoard(ctx?.projectId, result.document)
      set({ document: result.document, digesting: false })
      deliverNewProposals(result.newProposals, source === 'scheduled')
      return result.newProposals
    } catch (err) {
      set({
        digesting: false,
        error: err instanceof Error ? err.message : 'Digest failed',
      })
      return []
    }
  },

  updateSchedule: async (patch) => {
    const nowIso = new Date().toISOString()
    const next: TeamBoardDocument = {
      ...get().document,
      schedule: { ...get().document.schedule, ...patch },
      updatedAt: nowIso,
    }
    set({ document: next })
    const saved = await persistDocument(next)
    set({ document: saved })
  },

  setThreadCaptureEnabled: async (threadId, enabled) => {
    const nowIso = new Date().toISOString()
    const next: TeamBoardDocument = {
      ...get().document,
      threadPolicies: { ...get().document.threadPolicies, [threadId]: enabled },
      updatedAt: nowIso,
    }
    set({ document: next })
    const saved = await persistDocument(next)
    set({ document: saved })
  },

  toggleCandidate: async (proposalId, candidateId) => {
    const nowIso = new Date().toISOString()
    const next: TeamBoardDocument = {
      ...get().document,
      proposals: get().document.proposals.map((proposal) =>
        proposal.id === proposalId && proposal.status === 'pending'
          ? {
              ...proposal,
              candidates: proposal.candidates.map((cand) =>
                cand.id === candidateId ? { ...cand, selected: !cand.selected } : cand,
              ),
              updatedAt: nowIso,
            }
          : proposal,
      ),
      updatedAt: nowIso,
    }
    set({ document: next })
    const saved = await persistDocument(next)
    set({ document: saved })
  },

  updateCandidate: async (proposalId, candidateId, patch) => {
    const nowIso = new Date().toISOString()
    const next: TeamBoardDocument = {
      ...get().document,
      proposals: get().document.proposals.map((proposal) =>
        proposal.id === proposalId && proposal.status === 'pending'
          ? {
              ...proposal,
              candidates: proposal.candidates.map((cand) =>
                cand.id === candidateId ? { ...cand, ...patch } : cand,
              ),
              updatedAt: nowIso,
            }
          : proposal,
      ),
      updatedAt: nowIso,
    }
    set({ document: next })
    const saved = await persistDocument(next)
    set({ document: saved })
  },

  setProposalPrivacy: async (proposalId, patch) => {
    const nowIso = new Date().toISOString()
    const next: TeamBoardDocument = {
      ...get().document,
      proposals: get().document.proposals.map((proposal) =>
        proposal.id === proposalId && proposal.status === 'pending'
          ? { ...proposal, ...patch, updatedAt: nowIso }
          : proposal,
      ),
      updatedAt: nowIso,
    }
    set({ document: next })
    const saved = await persistDocument(next)
    set({ document: saved })
  },

  approveProposal: async (proposalId, options) => {
    const res = applyProposalApproval({
      document: get().document,
      proposalId,
      approverId: options?.approverId ?? SELF_PERSON_ID,
      forcePublish: options?.forcePublish,
    })
    set({ document: res.document })
    const saved = await persistDocument(res.document)
    set({ document: saved })
    return res.published
  },

  dismissProposal: async (proposalId) => {
    const next = dismissProposal({
      document: get().document,
      proposalId,
      actorId: SELF_PERSON_ID,
    })
    set({ document: next })
    const saved = await persistDocument(next)
    set({ document: saved })
  },

  moveCard: async (cardId, status) => {
    const nowIso = new Date().toISOString()
    const next: TeamBoardDocument = {
      ...get().document,
      cards: get().document.cards.map((card) =>
        card.id === cardId ? { ...card, status, updatedAt: nowIso } : card,
      ),
      updatedAt: nowIso,
    }
    set({ document: next })
    const saved = await persistDocument(next)
    set({ document: saved })
  },

  updateCard: async (cardId, patch) => {
    const nowIso = new Date().toISOString()
    const next: TeamBoardDocument = {
      ...get().document,
      cards: get().document.cards.map((card) =>
        card.id === cardId ? { ...card, ...patch, updatedAt: nowIso } : card,
      ),
      updatedAt: nowIso,
    }
    set({ document: next })
    const saved = await persistDocument(next)
    set({ document: saved })
  },

  addComment: async (cardId, body, mentions = []) => {
    const trimmed = body.trim()
    if (!trimmed) return
    const card = get().document.cards.find((c) => c.id === cardId)
    if (!card) return
    const nowMs = Date.now()
    const nowIso = new Date(nowMs).toISOString()
    const authorName = displayNameForParticipant(SELF_PERSON_ID)
    const comment = {
      id: makeBoardId('cmt', nowMs),
      authorId: SELF_PERSON_ID,
      authorName,
      body: trimmed,
      mentions,
      pinned: false,
      createdAt: nowIso,
    }
    const next: TeamBoardDocument = {
      ...get().document,
      cards: get().document.cards.map((item) =>
        item.id === cardId
          ? { ...item, comments: [...(item.comments ?? []), comment], updatedAt: nowIso }
          : item,
      ),
      updatedAt: nowIso,
    }
    set({ document: next })
    if (mentions.length > 0) {
      useNotificationCenterStore.getState().pushNotification({
        kind: 'decision',
        title: `Clarification requested on "${card.title}"`,
        body: trimmed.slice(0, 140),
        destination: 'reminder',
        actionRequired: true,
        urgency: 1,
        valueDensity: 2,
      })
    }
    const saved = await persistDocument(next)
    set({ document: saved })
  },

  togglePinComment: async (cardId, commentId) => {
    const nowIso = new Date().toISOString()
    const next: TeamBoardDocument = {
      ...get().document,
      cards: get().document.cards.map((card) =>
        card.id === cardId
          ? {
              ...card,
              comments: (card.comments ?? []).map((cmt) =>
                cmt.id === commentId ? { ...cmt, pinned: !cmt.pinned } : cmt,
              ),
              updatedAt: nowIso,
            }
          : card,
      ),
      updatedAt: nowIso,
    }
    set({ document: next })
    const saved = await persistDocument(next)
    set({ document: saved })
  },

  deleteComment: async (cardId, commentId) => {
    const nowIso = new Date().toISOString()
    const next: TeamBoardDocument = {
      ...get().document,
      cards: get().document.cards.map((card) =>
        card.id === cardId
          ? {
              ...card,
              comments: (card.comments ?? []).filter((cmt) => cmt.id !== commentId),
              updatedAt: nowIso,
            }
          : card,
      ),
      updatedAt: nowIso,
    }
    set({ document: next })
    const saved = await persistDocument(next)
    set({ document: saved })
  },

  askAiAboutCard: async (cardId, question) => {
    const card = get().document.cards.find((c) => c.id === cardId)
    if (!card) return
    const chatMessages = useCollaborationChatStore.getState().messages
    const nearbyBySignalId: Record<string, NearbyChatMessage[]> = {}

    for (const sig of card.signals) {
      if (sig.hideExcerpt || sig.messageIds.length === 0) continue
      const threadMsgs = chatMessages
        .filter((m) => m.threadId === sig.threadId && (m.kind ?? 'text') === 'text')
        .sort((a, b) => a.createdAt - b.createdAt)
      const anchorIds = new Set(sig.messageIds)
      const indices: number[] = []
      threadMsgs.forEach((m, idx) => {
        if (anchorIds.has(m.id)) indices.push(idx)
      })
      if (indices.length === 0) continue
      const start = Math.max(0, Math.min(...indices) - 4)
      const end = Math.min(threadMsgs.length - 1, Math.max(...indices) + 4)
      nearbyBySignalId[sig.id] = threadMsgs
        .slice(start, end + 1)
        .filter((m) => !anchorIds.has(m.id))
        .slice(0, 8)
        .map((m) => ({
          id: m.id,
          authorName: displayNameForParticipant(m.authorId),
          body: m.body,
        }))
    }

    const prompt = buildCardAiContextPrompt({
      card,
      question:
        question?.trim() || '请用通俗易懂的方式帮我讲清这件事的来龙去脉、背景以及对项目的影响。',
      nearbyBySignalId,
    })

    const wb = useWorkbenchStore.getState()
    wb.setRightPanelOpen(true)
    if (typeof wb.setChatMode === 'function') {
      await wb.setChatMode('ask')
    }
    if (typeof wb.sendPrompt === 'function') {
      await wb.sendPrompt(prompt)
    }
  },

  archiveCard: async (cardId) => {
    const nowIso = new Date().toISOString()
    const next: TeamBoardDocument = {
      ...get().document,
      cards: get().document.cards.map((card) =>
        card.id === cardId ? { ...card, archived: true, updatedAt: nowIso } : card,
      ),
      updatedAt: nowIso,
    }
    set((state) => ({
      document: next,
      selectedCardId: state.selectedCardId === cardId ? null : state.selectedCardId,
    }))
    const saved = await persistDocument(next)
    set({ document: saved })
  },

  promoteCardToTimeline: async (cardId) => {
    const card = get().document.cards.find((c) => c.id === cardId)
    if (!card) return
    const reminder = useReminderGraphStore.getState()
    const memoText = card.summary ? `${card.title} — ${card.summary}` : card.title
    await reminder.upsertMemo({
      text: memoText.slice(0, 400),
    })
    reminder.setPage('timeline')
  },

  discussCard: (cardId) => {
    const card = get().document.cards.find((c) => c.id === cardId)
    if (!card) return
    const chat = useCollaborationChatStore.getState()
    chat.setMode('chat')
    chat.openWorkThread({
      notificationId: `board_${card.id}`,
      title: card.title,
      body: card.summary,
    })
    useReminderGraphStore.getState().setPage('notifications')
  },

  openProposalInChat: (proposalId) => {
    const proposal = get().document.proposals.find((p) => p.id === proposalId)
    if (!proposal) return
    const chat = useCollaborationChatStore.getState()
    chat.setMode('chat')
    chat.openThread(proposal.threadId)
    set({ pendingDrawerOpen: false })
    useReminderGraphStore.getState().setPage('notifications')
  },
}))

export function selectPendingProposals(doc: TeamBoardDocument): BoardDigestProposal[] {
  return doc.proposals.filter((p) => p.status === 'pending')
}

export function selectActiveBoardCards(doc: TeamBoardDocument): BoardCard[] {
  return doc.cards.filter((c) => !c.archived)
}

export const BOARD_PRIORITIES: readonly BoardCardPriority[] = ['low', 'medium', 'high']
