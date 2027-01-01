import { create } from 'zustand'
import type {
  ReminderChecklistItem,
  ReminderComposerMode,
  ReminderDayMutation,
  ReminderMemoInput,
  ReminderMemoStatus,
  ReminderSourceExcerptResult,
  ReminderTimelineDocument,
  ReminderTimelineItem,
  ReminderWorkSession,
  ReminderWorkSessionInput,
} from '@contracts/index'
import {
  collectFreshDueReminderEvents,
  collectReminderNotifyEvents,
  resetReminderDueNotifications,
} from '../notifications/reminderNotification'
import {
  applySampleDayMutation,
  applySampleMilestoneStatus,
  applySampleReorder,
  sampleExcerptForItem,
} from '../components/ReminderGraph/sample/reminderGraphSampleData'
import {
  reminderGraphSampleEnabled,
  useReminderGraphSampleStore,
} from '../components/ReminderGraph/sample/reminderGraphSampleStore'
import { getMessages } from '../i18n'
import { useWorkbenchStore } from './workbenchStore'

function reminderSampleEnabled(): boolean {
  return reminderGraphSampleEnabled()
}

function sampleToast(path: 'sync' | 'edit') {
  const locale = useWorkbenchStore.getState().locale
  const messages = getMessages(locale).chat.reminderGraph.sample
  useWorkbenchStore.getState().pushToast({
    type: 'info',
    message: path === 'sync' ? messages.noBackend : messages.noBackendEdit,
  })
}

function commitSampleDocument(document: ReminderTimelineDocument) {
  useReminderGraphSampleStore.getState().replaceDocument(document)
  useReminderGraphStore.setState({ document })
}

function focusPendingOfferDate(document: ReminderTimelineDocument | null) {
  const offer = document?.pendingEditOffer
  if (!offer) return
  const beforeItemIds = new Set(offer.timelineBefore.items.map((item) => item.id))
  const beforeSessionIds = new Set(
    (offer.timelineBefore.sessions ?? []).map((session) => session.id),
  )
  const createdItem = offer.timelineAfter.items.find((item) => !beforeItemIds.has(item.id))
  const createdSession = (offer.timelineAfter.sessions ?? []).find(
    (session) => !beforeSessionIds.has(session.id),
  )
  const dateKey =
    (createdItem
      ? itemDateKey(createdItem, offer.timelineAfter.sessions ?? [])
      : null) ??
    createdSession?.date ??
    null
  if (dateKey) useReminderGraphStore.getState().setSelectedDate(dateKey)
}

function emitReminderEvents(
  before: ReminderTimelineDocument | null | undefined,
  after: ReminderTimelineDocument | null | undefined,
  focusedItemId: string | null,
  silent = false,
) {
  const events = collectReminderNotifyEvents(before, after)
  if (events.length === 0) return
  useWorkbenchStore.getState().notifyReminderEvents(events, {
    focusedItemId,
    ...(silent ? { silent: true } : {}),
  })
}

export type ReminderFilter =
  | 'all'
  | 'milestones'
  | 'reminders'
  | 'overdue'
  | 'conflicts'
  | 'inbox'

export type ReminderComposerSheet = 'none' | 'activity' | 'context'

export type ReminderGraphPage = 'timeline' | 'notifications' | 'board'

function localDateKey(date = new Date()): string {
  const y = date.getFullYear()
  const m = String(date.getMonth() + 1).padStart(2, '0')
  const d = String(date.getDate()).padStart(2, '0')
  return `${y}-${m}-${d}`
}

function parseDateKey(dateKey: string): Date {
  const [y, m, d] = dateKey.split('-').map(Number)
  return new Date(y ?? 1970, (m ?? 1) - 1, d ?? 1)
}

interface ReminderGraphStore {
  document: ReminderTimelineDocument | null
  selectedId: string | null
  /** Row ids with summary expanded (independent of selection / detail). */
  expandedSummaryIds: string[]
  /** Drill-down detail item; null = day list view. */
  detailItemId: string | null
  detailExcerpt: ReminderSourceExcerptResult | null
  detailSourceIndex: number
  detailLoading: boolean
  selectedDate: string
  calendarMonth: string
  filter: ReminderFilter
  page: ReminderGraphPage
  composerDraft: string
  composerSheet: ReminderComposerSheet
  askReply: string | null
  busy: boolean
  /** Bumped by cancelAuthoring so late sendAuthoringTurn results are ignored. */
  authoringEpoch: number
  syncing: boolean
  error: string | null
  /** Local drag preview before confirm dialog. */
  dragPreview: { itemId: string; phaseIndex: number; manualOrder: number } | null
  confirmOpen: boolean
  sessionDraftOpen: boolean

  setComposerDraft: (value: string) => void
  setFilter: (filter: ReminderFilter) => void
  setPage: (page: ReminderGraphPage) => void
  selectItem: (id: string | null) => void
  toggleSummaryExpanded: (id: string) => void
  setSelectedDate: (dateKey: string) => void
  setCalendarMonth: (monthKey: string) => void
  openDetail: (itemId: string) => Promise<void>
  closeDetail: () => void
  setDetailSourceIndex: (index: number) => Promise<void>
  setSessionDraftOpen: (open: boolean) => void
  toggleComposerSheet: (sheet: Exclude<ReminderComposerSheet, 'none'>) => void
  clearError: () => void
  clear: () => void
  loadForWorkspace: () => Promise<void>
  syncNow: (options?: { silent?: boolean }) => Promise<void>
  setComposerMode: (mode: ReminderComposerMode) => Promise<void>
  beginReorderConfirm: (itemId: string, phaseIndex: number, manualOrder: number) => void
  cancelReorderConfirm: () => void
  confirmReorder: () => Promise<void>
  acceptEditOffer: () => Promise<void>
  dismissEditOffer: () => Promise<void>
  completeMilestone: (milestoneId: string, passed: boolean) => Promise<void>
  applyDayMutation: (mutation: ReminderDayMutation) => Promise<void>
  upsertSession: (session: ReminderWorkSessionInput) => Promise<void>
  deleteSession: (sessionId: string) => Promise<void>
  assignItemToSession: (
    itemId: string,
    sessionId: string | null,
    scheduledDate?: string | null,
  ) => Promise<void>
  upsertMemo: (memo: ReminderMemoInput) => Promise<void>
  deleteMemo: (memoId: string) => Promise<void>
  promoteMemo: (memoId: string, sessionId?: string | null) => Promise<void>
  /**
   * Best-effort lifecycle / link update for an inbox idea (DeepTalk ↔ memo).
   * Silent on failure: the memo may have been deleted while the chat lives on.
   */
  linkMemo: (
    memoId: string,
    patch: {
      status?: ReminderMemoStatus
      linkedChatSessionId?: string
      linkedThesisId?: string
    },
  ) => Promise<void>
  setChecklist: (itemId: string, checklist: ReminderChecklistItem[]) => Promise<void>
  sendAuthoringTurn: (options?: {
    prompt?: string
    refs?: Array<{
      kind: 'diagram' | 'file' | 'feature' | 'node'
      id?: string
      path?: string
      title?: string
    }>
  }) => Promise<void>
  scanDueReminders: () => Promise<void>
  /** Soft-cancel in-flight authoring turn. */
  cancelAuthoring: () => void
}

function projectClient() {
  const { client, project } = useWorkbenchStore.getState()
  if (!client || !project) return null
  return { client, projectId: project.projectId }
}

async function loadExcerptForItem(
  item: ReminderTimelineItem,
  sourceIndex: number,
): Promise<ReminderSourceExcerptResult | null> {
  const ctx = projectClient()
  const ref = item.sourceRefs?.[sourceIndex] ?? item.sourceRefs?.[0]
  if (!ctx || !ref) return null
  return ctx.client.getReminderSourceExcerpt(ctx.projectId, {
    path: ref.path,
    heading: ref.heading,
    maxChars: 8_000,
  })
}

export const useReminderGraphStore = create<ReminderGraphStore>((set, get) => ({
  document: null,
  selectedId: null,
  expandedSummaryIds: [],
  detailItemId: null,
  detailExcerpt: null,
  detailSourceIndex: 0,
  detailLoading: false,
  selectedDate: localDateKey(),
  calendarMonth: localDateKey().slice(0, 7),
  filter: 'all',
  page: 'timeline',
  composerDraft: '',
  composerSheet: 'none',
  askReply: null,
  busy: false,
  authoringEpoch: 0,
  syncing: false,
  error: null,
  dragPreview: null,
  confirmOpen: false,
  sessionDraftOpen: false,

  setComposerDraft: (value) => set({ composerDraft: value }),
  setFilter: (filter) => set({ filter }),
  setPage: (page) => set({ page, ...(page === 'timeline' ? {} : { detailItemId: null }) }),
  selectItem: (id) =>
    set({
      selectedId: id,
      ...(id ? { composerSheet: 'context' as const } : {}),
    }),
  toggleSummaryExpanded: (id) =>
    set((state) => ({
      expandedSummaryIds: state.expandedSummaryIds.includes(id)
        ? state.expandedSummaryIds.filter((entry) => entry !== id)
        : [...state.expandedSummaryIds, id],
    })),
  setSelectedDate: (dateKey) =>
    set({
      selectedDate: dateKey,
      calendarMonth: dateKey.slice(0, 7),
      detailItemId: null,
      detailExcerpt: null,
    }),
  setCalendarMonth: (monthKey) => set({ calendarMonth: monthKey }),
  openDetail: async (itemId) => {
    const document = get().document
    const item = document?.items.find((entry) => entry.id === itemId)
    if (!item) return
    set({
      detailItemId: itemId,
      selectedId: itemId,
      detailSourceIndex: 0,
      detailLoading: true,
      detailExcerpt: null,
      page: 'timeline',
    })
    if (reminderSampleEnabled()) {
      set({
        detailExcerpt: sampleExcerptForItem(item, 0),
        detailLoading: false,
      })
      return
    }
    try {
      const excerpt = await loadExcerptForItem(item, 0)
      if (get().detailItemId !== itemId) return
      set({ detailExcerpt: excerpt, detailLoading: false })
    } catch (error) {
      if (get().detailItemId !== itemId) return
      set({
        detailLoading: false,
        error: error instanceof Error ? error.message : String(error),
      })
    }
  },
  closeDetail: () =>
    set({
      detailItemId: null,
      detailExcerpt: null,
      detailSourceIndex: 0,
      detailLoading: false,
    }),
  setDetailSourceIndex: async (index) => {
    const document = get().document
    const itemId = get().detailItemId
    const item = document?.items.find((entry) => entry.id === itemId)
    if (!item || !itemId) return
    set({ detailSourceIndex: index, detailLoading: true })
    if (reminderSampleEnabled()) {
      set({
        detailExcerpt: sampleExcerptForItem(item, index),
        detailLoading: false,
      })
      return
    }
    try {
      const excerpt = await loadExcerptForItem(item, index)
      if (get().detailItemId !== itemId) return
      set({ detailExcerpt: excerpt, detailLoading: false })
    } catch (error) {
      if (get().detailItemId !== itemId) return
      set({
        detailLoading: false,
        error: error instanceof Error ? error.message : String(error),
      })
    }
  },
  setSessionDraftOpen: (open) => set({ sessionDraftOpen: open }),
  toggleComposerSheet: (sheet) =>
    set((state) => ({
      composerSheet: state.composerSheet === sheet ? 'none' : sheet,
    })),
  clearError: () => set({ error: null }),
  clear: () => {
    resetReminderDueNotifications()
    set({
      document: null,
      selectedId: null,
      expandedSummaryIds: [],
      detailItemId: null,
      detailExcerpt: null,
      detailSourceIndex: 0,
      detailLoading: false,
      selectedDate: localDateKey(),
      calendarMonth: localDateKey().slice(0, 7),
      composerDraft: '',
      composerSheet: 'none',
      askReply: null,
      busy: false,
      authoringEpoch: 0,
      syncing: false,
      error: null,
      dragPreview: null,
      confirmOpen: false,
      sessionDraftOpen: false,
    })
  },

  loadForWorkspace: async () => {
    if (reminderSampleEnabled()) {
      set({
        document: useReminderGraphSampleStore.getState().snapshot.document,
        busy: false,
        error: null,
      })
      return
    }
    const ctx = projectClient()
    if (!ctx) {
      get().clear()
      return
    }
    set({ busy: true, error: null })
    try {
      const before = get().document
      const document = await ctx.client.getReminderTimeline(ctx.projectId)
      set({ document, busy: false })
      // Workspace load baseline must never flood popups (diff vs previous repo).
      emitReminderEvents(before, document, get().selectedId, true)
    } catch (error) {
      set({
        busy: false,
        error: error instanceof Error ? error.message : String(error),
      })
    }
  },

  syncNow: async (options) => {
    if (reminderSampleEnabled()) {
      const scenario = useReminderGraphSampleStore.getState().scenario
      useReminderGraphSampleStore.getState().enable(scenario)
      sampleToast('sync')
      return
    }
    const ctx = projectClient()
    if (!ctx) return
    const before = get().document
    set({ syncing: true, error: null, composerSheet: 'activity' })
    try {
      const document = await ctx.client.syncReminderTimeline(ctx.projectId)
      set({ document, syncing: false })
      emitReminderEvents(before, document, get().selectedId, options?.silent === true)
    } catch (error) {
      set({
        syncing: false,
        error: error instanceof Error ? error.message : String(error),
        composerSheet: 'activity',
      })
    }
  },

  setComposerMode: async (mode) => {
    if (reminderSampleEnabled()) {
      const document = get().document
      if (!document) return
      commitSampleDocument({ ...document, composerMode: mode })
      return
    }
    const ctx = projectClient()
    if (!ctx) return
    try {
      const document = await ctx.client.setReminderComposerMode(ctx.projectId, mode)
      set({ document })
    } catch (error) {
      set({ error: error instanceof Error ? error.message : String(error) })
    }
  },

  beginReorderConfirm: (itemId, phaseIndex, manualOrder) => {
    set({
      dragPreview: { itemId, phaseIndex, manualOrder },
      confirmOpen: true,
    })
  },

  cancelReorderConfirm: () => {
    set({ dragPreview: null, confirmOpen: false })
  },

  confirmReorder: async () => {
    const preview = get().dragPreview
    if (reminderSampleEnabled()) {
      const document = get().document
      if (!document || !preview) return
      commitSampleDocument(
        applySampleReorder(
          document,
          preview.itemId,
          preview.phaseIndex,
          preview.manualOrder,
        ),
      )
      set({ confirmOpen: false, dragPreview: null })
      return
    }
    const ctx = projectClient()
    if (!ctx || !preview) return
    set({ busy: true, error: null })
    try {
      const document = await ctx.client.reorderReminderItem(ctx.projectId, {
        itemId: preview.itemId,
        newPhaseIndex: preview.phaseIndex,
        newManualOrder: preview.manualOrder,
        confirm: false,
      })
      set({
        document,
        busy: false,
        confirmOpen: false,
        dragPreview: null,
      })
    } catch (error) {
      set({
        busy: false,
        confirmOpen: false,
        dragPreview: null,
        error: error instanceof Error ? error.message : String(error),
      })
    }
  },

  acceptEditOffer: async () => {
    if (reminderSampleEnabled()) {
      const document = get().document
      const offer = document?.pendingEditOffer
      if (!document || !offer) return
      commitSampleDocument({
        ...document,
        items: offer.timelineAfter.items,
        sessions: offer.timelineAfter.sessions ?? document.sessions,
        memos: offer.timelineAfter.memos ?? document.memos,
        pendingEditOffer: null,
      })
      set({ askReply: null })
      void get().scanDueReminders()
      return
    }
    const ctx = projectClient()
    if (!ctx) return
    const before = get().document
    set({ busy: true, error: null })
    try {
      const document = await ctx.client.acceptReminderEditOffer(ctx.projectId)
      set({ document, busy: false, askReply: null })
      emitReminderEvents(before, document, get().selectedId)
      void get().scanDueReminders()
    } catch (error) {
      set({
        busy: false,
        error: error instanceof Error ? error.message : String(error),
      })
    }
  },

  dismissEditOffer: async () => {
    if (reminderSampleEnabled()) {
      const document = get().document
      const offer = document?.pendingEditOffer
      if (!document) return
      commitSampleDocument({
        ...document,
        items: offer?.timelineBefore.items ?? document.items,
        sessions: offer?.timelineBefore.sessions ?? document.sessions,
        memos: offer?.timelineBefore.memos ?? document.memos,
        pendingEditOffer: null,
      })
      set({ askReply: null })
      return
    }
    const ctx = projectClient()
    if (!ctx) return
    set({ busy: true, error: null })
    try {
      const document = await ctx.client.dismissReminderEditOffer(ctx.projectId)
      set({ document, busy: false, askReply: null })
    } catch (error) {
      set({
        busy: false,
        error: error instanceof Error ? error.message : String(error),
      })
    }
  },

  completeMilestone: async (milestoneId, passed) => {
    if (reminderSampleEnabled()) {
      const document = get().document
      if (!document) return
      commitSampleDocument(applySampleMilestoneStatus(document, milestoneId, passed))
      return
    }
    const ctx = projectClient()
    if (!ctx) return
    const before = get().document
    set({ busy: true, error: null })
    try {
      const document = await ctx.client.setReminderMilestoneStatus(ctx.projectId, {
        milestoneId,
        status: passed ? 'passed' : 'upcoming',
        source: 'manual',
      })
      set({ document, busy: false })
      emitReminderEvents(before, document, get().selectedId)
    } catch (error) {
      set({
        busy: false,
        error: error instanceof Error ? error.message : String(error),
      })
    }
  },

  applyDayMutation: async (mutation) => {
    if (reminderSampleEnabled()) {
      const document = get().document
      if (!document) return
      try {
        commitSampleDocument(applySampleDayMutation(document, mutation))
        set({ sessionDraftOpen: false, error: null })
      } catch (error) {
        set({ error: error instanceof Error ? error.message : String(error) })
      }
      return
    }
    const ctx = projectClient()
    if (!ctx) return
    set({ busy: true, error: null })
    try {
      const document = await ctx.client.applyReminderDayMutation(ctx.projectId, mutation)
      set({ document, busy: false, sessionDraftOpen: false })
    } catch (error) {
      set({
        busy: false,
        error: error instanceof Error ? error.message : String(error),
      })
    }
  },

  upsertSession: async (session) => {
    await get().applyDayMutation({ op: 'upsert_session', session })
  },

  deleteSession: async (sessionId) => {
    await get().applyDayMutation({ op: 'delete_session', sessionId })
  },

  assignItemToSession: async (itemId, sessionId, scheduledDate) => {
    await get().applyDayMutation({
      op: 'assign_item',
      itemId,
      sessionId,
      scheduledDate: scheduledDate === undefined ? undefined : scheduledDate,
    })
  },

  upsertMemo: async (memo) => {
    await get().applyDayMutation({ op: 'upsert_memo', memo })
  },

  deleteMemo: async (memoId) => {
    await get().applyDayMutation({ op: 'delete_memo', memoId })
  },

  promoteMemo: async (memoId, sessionId = null) => {
    await get().applyDayMutation({
      op: 'promote_memo',
      memoId,
      date: get().selectedDate,
      sessionId,
    })
  },

  linkMemo: async (memoId, patch) => {
    if (reminderSampleEnabled()) {
      const document = get().document
      if (!document) return
      try {
        commitSampleDocument(
          applySampleDayMutation(document, { op: 'link_memo', memoId, ...patch }),
        )
      } catch {
        /* memo gone — sample chat must not fail because of it */
      }
      return
    }
    const ctx = projectClient()
    if (!ctx) return
    try {
      const document = await ctx.client.applyReminderDayMutation(ctx.projectId, {
        op: 'link_memo',
        memoId,
        ...patch,
      })
      set({ document })
    } catch {
      /* memo gone or storage unavailable — the chat must not fail because of it */
    }
  },

  setChecklist: async (itemId, checklist) => {
    await get().applyDayMutation({ op: 'set_checklist', itemId, checklist })
  },

  cancelAuthoring: () => {
    if (!get().busy) return
    set((state) => ({
      busy: false,
      authoringEpoch: state.authoringEpoch + 1,
    }))
  },

  sendAuthoringTurn: async (options) => {
    const fromComposer = options?.prompt == null
    const draft = (options?.prompt ?? get().composerDraft).trim()
    const document = get().document
    const locale = useWorkbenchStore.getState().locale === 'en' ? 'en' : 'zh'
    const request = {
      mode: document?.composerMode ?? 'ask',
      prompt: draft,
      locale,
      timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone,
      nowIso: new Date().toISOString(),
      selectedDate: get().selectedDate,
      selectedItemId: get().selectedId,
      ...(options?.refs?.length ? { refs: options.refs } : {}),
    } as const
    if (reminderSampleEnabled()) {
      if (!draft || !document) return
      set({ busy: true, error: null, askReply: null, composerSheet: 'activity' })
      const { runReminderAuthoringTurn } = await import(
        '../../../services/reminder-graph/prompt-authoring.js'
      )
      const result = await runReminderAuthoringTurn(document, request)
      const keepDraft =
        result.disposition === 'clarify' || result.disposition === 'blocked'
      commitSampleDocument(result.document)
      if (result.disposition === 'offer') {
        sampleToast('edit')
        focusPendingOfferDate(result.document)
      }
      set({
        busy: false,
        composerDraft: fromComposer && !keepDraft ? '' : get().composerDraft,
        askReply: result.reply ?? null,
        composerSheet: 'activity',
      })
      return
    }
    const ctx = projectClient()
    if (!ctx || !draft || !document) return
    const epoch = get().authoringEpoch
    set({ busy: true, error: null, askReply: null, composerSheet: 'activity' })
    try {
      const result = await ctx.client.sendReminderAuthoringTurn(ctx.projectId, request)
      if (get().authoringEpoch !== epoch) return
      const keepDraft =
        result.disposition === 'clarify' || result.disposition === 'blocked'
      const hasOffer = Boolean(result.document.pendingEditOffer)
      set({
        document: result.document,
        busy: false,
        composerDraft: fromComposer && !keepDraft ? '' : get().composerDraft,
        askReply: result.reply ?? null,
        composerSheet: hasOffer || keepDraft ? 'activity' : get().composerSheet,
      })
      if (hasOffer) focusPendingOfferDate(result.document)
    } catch (error) {
      if (get().authoringEpoch !== epoch) return
      set({
        busy: false,
        error: error instanceof Error ? error.message : String(error),
        composerSheet: 'activity',
      })
    }
  },

  scanDueReminders: async () => {
    const silentStartup = useWorkbenchStore.getState().isRepoOpenSilentWindow()
    if (reminderSampleEnabled()) {
      const before = get().document
      const events = collectFreshDueReminderEvents(get().document)
      if (events.length === 0) return
      // First baseline (or repo-open silent window): land quietly in mailbox.
      useWorkbenchStore.getState().notifyReminderEvents(events, {
        focusedItemId: get().selectedId,
        ...(before == null || silentStartup ? { silent: true } : {}),
      })
      return
    }
    const ctx = projectClient()
    if (!ctx) return
    const before = get().document
    try {
      const document = await ctx.client.getReminderTimeline(ctx.projectId)
      set({ document })
      // Establishing the first baseline after open must not flood popup banners.
      emitReminderEvents(
        before,
        document,
        get().selectedId,
        before == null || silentStartup,
      )
    } catch {
      /* due scan is best-effort */
    }
  },
}))

export function reminderDocumentForDisplay(
  document: ReminderTimelineDocument | null,
): ReminderTimelineDocument | null {
  const offer = document?.pendingEditOffer
  if (!document || !offer) return document
  return {
    ...document,
    items: offer.timelineAfter.items,
    sessions: offer.timelineAfter.sessions ?? document.sessions,
    memos: offer.timelineAfter.memos ?? document.memos,
  }
}

export function reminderOfferPreview(document: ReminderTimelineDocument | null): {
  addedItemIds: Set<string>
  changedItemIds: Set<string>
  addedSessionIds: Set<string>
  changedSessionIds: Set<string>
} {
  const empty = {
    addedItemIds: new Set<string>(),
    changedItemIds: new Set<string>(),
    addedSessionIds: new Set<string>(),
    changedSessionIds: new Set<string>(),
  }
  const offer = document?.pendingEditOffer
  if (!offer) return empty
  const beforeItems = new Map(offer.timelineBefore.items.map((item) => [item.id, item]))
  for (const item of offer.timelineAfter.items) {
    const prev = beforeItems.get(item.id)
    if (!prev) empty.addedItemIds.add(item.id)
    else if (JSON.stringify(prev) !== JSON.stringify(item)) empty.changedItemIds.add(item.id)
  }
  const beforeSessions = new Map(
    (offer.timelineBefore.sessions ?? []).map((session) => [session.id, session]),
  )
  for (const session of offer.timelineAfter.sessions ?? []) {
    const prev = beforeSessions.get(session.id)
    if (!prev) empty.addedSessionIds.add(session.id)
    else if (JSON.stringify(prev) !== JSON.stringify(session)) {
      empty.changedSessionIds.add(session.id)
    }
  }
  return empty
}

export function filterReminderItems(
  items: ReminderTimelineItem[],
  filter: ReminderFilter,
): ReminderTimelineItem[] {
  switch (filter) {
    case 'milestones':
      return items.filter((item) => item.kind === 'milestone')
    case 'reminders':
      return items.filter((item) => item.kind === 'reminder')
    case 'inbox':
      return items.filter((item) => item.kind === 'inbox')
    case 'conflicts':
      return items.filter((item) => item.reminderStatus === 'conflict')
    case 'overdue':
      return items.filter((item) => {
        if (item.kind === 'reminder' && item.reminderStatus === 'ready') return true
        if (item.kind === 'milestone' && item.milestoneStatus === 'due') return true
        const due = item.dueAt ?? item.targetDate
        if (!due) return false
        return Date.parse(due) < Date.now() && item.milestoneStatus !== 'passed'
      })
    default:
      return items
  }
}

export function itemDateKey(
  item: ReminderTimelineItem,
  sessions: ReminderWorkSession[],
): string | null {
  if (item.sessionId) {
    const session = sessions.find((entry) => entry.id === item.sessionId)
    if (session) return session.date
  }
  if (item.scheduledDate) return item.scheduledDate.slice(0, 10)
  if (item.targetDate) return item.targetDate.slice(0, 10)
  if (item.dueAt) return item.dueAt.slice(0, 10)
  return null
}

export function itemBelongsToSelectedDate(
  item: ReminderTimelineItem,
  dateKey: string,
  sessions: ReminderWorkSession[],
): boolean {
  return itemDateKey(item, sessions) === dateKey
}

export function datesWithReminderLoad(
  document: ReminderTimelineDocument | null,
): Set<string> {
  const dates = new Set<string>()
  if (!document) return dates
  for (const session of document.sessions ?? []) dates.add(session.date)
  for (const item of document.items) {
    const key = itemDateKey(item, document.sessions ?? [])
    if (key) dates.add(key)
  }
  return dates
}

export function sessionsForDate(
  document: ReminderTimelineDocument | null,
  dateKey: string,
): ReminderWorkSession[] {
  return (document?.sessions ?? [])
    .filter((session) => session.date === dateKey)
    .slice()
    .sort((a, b) => a.startTime.localeCompare(b.startTime))
}

export function itemsForSession(
  document: ReminderTimelineDocument | null,
  sessionId: string,
  filter: ReminderFilter,
): ReminderTimelineItem[] {
  const items = filterReminderItems(document?.items ?? [], filter).filter(
    (item) => item.sessionId === sessionId,
  )
  return items.slice().sort((a, b) => {
    if (a.manualOrder !== b.manualOrder) return a.manualOrder - b.manualOrder
    return a.title.localeCompare(b.title)
  })
}

export function unscheduledForDate(
  document: ReminderTimelineDocument | null,
  dateKey: string,
  filter: ReminderFilter,
): ReminderTimelineItem[] {
  const sessions = document?.sessions ?? []
  return filterReminderItems(document?.items ?? [], filter)
    .filter((item) => !item.sessionId && itemBelongsToSelectedDate(item, dateKey, sessions))
    .slice()
    .sort((a, b) => a.title.localeCompare(b.title))
}

/** Items not tied to any calendar day or session — planning backlog. */
export function undatedBacklogItems(
  document: ReminderTimelineDocument | null,
  filter: ReminderFilter,
): ReminderTimelineItem[] {
  const sessions = document?.sessions ?? []
  return filterReminderItems(document?.items ?? [], filter)
    .filter((item) => !item.sessionId && !itemDateKey(item, sessions))
    .slice()
    .sort((a, b) => a.title.localeCompare(b.title))
}

export function shiftMonth(monthKey: string, delta: number): string {
  const base = parseDateKey(`${monthKey}-01`)
  base.setMonth(base.getMonth() + delta)
  const y = base.getFullYear()
  const m = String(base.getMonth() + 1).padStart(2, '0')
  return `${y}-${m}`
}

export { localDateKey }
