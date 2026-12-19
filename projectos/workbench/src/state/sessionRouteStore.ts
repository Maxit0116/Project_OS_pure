import type {
  ChatSessionRecord,
  ComposerDraft,
  SessionRouteAction,
  SessionRouteSuggestionWithLlm,
} from '@contracts/index'
import {
  buildSessionRouteSuggestion,
  emptyComposerDraft,
  refineRouteSuggestionWithJudgment,
} from '@contracts/index'
import { create } from 'zustand'
import { getStoreMessage } from '../i18n/storeMessages'
import {
  loadSessionRoutePreferences,
  normalizeSessionRoutePreferences,
  saveSessionRoutePreferences,
  type SessionRoutePreferences,
} from '../preferences/sessionRoute'
import {
  bumpAffinityLlmCalls,
  loadSessionSweepPreferences,
  loadSessionSweepRuntime,
  saveSessionSweepRuntime,
  syncAffinityLlmBudgetDay,
} from '../preferences/sessionSweep'
import { useChatSessionStore } from './chatSessionStore'
import { useWorkbenchStore } from './workbenchStore'

interface RouteUndoSnapshot {
  previousSessionId: string
  targetSessionId: string
  action: SessionRouteAction
  routedDraft: ComposerDraft
  previousTargetDraft: ComposerDraft
}

interface SessionRouteStore {
  preferences: SessionRoutePreferences
  matching: boolean
  preview: SessionRouteSuggestionWithLlm | null
  lastApplied: SessionRouteSuggestionWithLlm | null
  setPreferences: (patch: Partial<SessionRoutePreferences>) => void
  clearPreview: () => void
  /** Score prompt (+ optional structured refs) against sessions; auto-apply when high confidence. */
  routeFromPrompt: (
    prompt: string,
    extraRefs?: readonly string[],
  ) => Promise<SessionRouteSuggestionWithLlm | null>
  /** Convenience wrapper extracting attachment refs from a ComposerDraft. */
  routeFromDraft: (draft: ComposerDraft) => Promise<SessionRouteSuggestionWithLlm | null>
  applySuggestion: (suggestion: SessionRouteSuggestionWithLlm) => Promise<boolean>
  applyActionOverride: (
    suggestion: SessionRouteSuggestionWithLlm,
    action: SessionRouteAction,
    targetSessionId?: string,
  ) => Promise<boolean>
  undoLastRoute: () => Promise<boolean>
}

let lastUndoSnapshot: RouteUndoSnapshot | null = null

export function extractDraftRouteRefs(draft: ComposerDraft): string[] {
  const refs: string[] = []
  for (const attachment of draft.attachments) {
    const ref = attachment.ref
    if (ref.kind === 'file' || ref.kind === 'folder' || ref.kind === 'rule' || ref.kind === 'selection') {
      refs.push(ref.path)
    } else if (ref.kind === 'node') {
      refs.push(ref.nodeId)
    } else if (ref.kind === 'skill') {
      refs.push(ref.skillId)
    } else if (ref.kind === 'chat') {
      refs.push(ref.sessionId)
    }
    if (attachment.label.trim()) {
      refs.push(attachment.label.trim())
    }
  }
  if (draft.invokedSkillId) {
    refs.push(draft.invokedSkillId)
  }
  return refs
}

function hasDraftPayload(draft: ComposerDraft): boolean {
  return Boolean(draft.text.trim() || draft.attachments.length > 0 || draft.invokedSkillId)
}

function cloneDraft(draft: ComposerDraft): ComposerDraft {
  return {
    text: draft.text,
    attachments: [...draft.attachments],
    ...(draft.invokedSkillId ? { invokedSkillId: draft.invokedSkillId } : {}),
  }
}

function mergeRoutedDraft(existing: ComposerDraft, incoming: ComposerDraft): ComposerDraft {
  if (!hasDraftPayload(existing)) return cloneDraft(incoming)
  if (!hasDraftPayload(incoming)) return cloneDraft(existing)
  const existingText = existing.text.trimEnd()
  const incomingText = incoming.text.trimStart()
  const text =
    existingText && incomingText ? `${existingText}\n${incomingText}` : existingText || incomingText
  const seen = new Set(existing.attachments.map((item) => item.id))
  const attachments = [...existing.attachments]
  for (const item of incoming.attachments) {
    if (!seen.has(item.id)) {
      attachments.push(item)
      seen.add(item.id)
    }
  }
  const invokedSkillId = incoming.invokedSkillId ?? existing.invokedSkillId
  return {
    text,
    attachments,
    ...(invokedSkillId ? { invokedSkillId } : {}),
  }
}

async function loadRecords(): Promise<ChatSessionRecord[]> {
  const { client, project } = useWorkbenchStore.getState()
  if (!client || !project) return []
  const index = await client.getChatSessionIndex(project.projectId)
  const activeHeads = index.heads.filter((head) => !head.isArchived)
  const loaded = await Promise.all(
    activeHeads.map((head) => client.getChatSession(project.projectId, head.id)),
  )
  return loaded.filter((record): record is ChatSessionRecord => Boolean(record))
}

function toastForApplied(
  suggestion: SessionRouteSuggestionWithLlm,
  onUndo?: () => void,
) {
  const { locale, pushToast } = useWorkbenchStore.getState()
  const key =
    suggestion.action === 'branch'
      ? 'chat.sessionRoute.appliedBranch'
      : suggestion.action === 'switch'
        ? 'chat.sessionRoute.appliedSwitch'
        : suggestion.action === 'new'
          ? 'chat.sessionRoute.appliedNew'
          : 'chat.sessionRoute.appliedStay'
  pushToast({
    type: 'success',
    message: getStoreMessage(locale, key, { title: suggestion.title }),
    autoDismiss: onUndo ? 7000 : 5000,
    ...(onUndo
      ? {
          action: {
            label: getStoreMessage(locale, 'chat.sessionRoute.undo'),
            onClick: onUndo,
          },
        }
      : {}),
  })
}

export const useSessionRouteStore = create<SessionRouteStore>((set, get) => ({
  preferences: loadSessionRoutePreferences(),
  matching: false,
  preview: null,
  lastApplied: null,

  setPreferences: (patch) => {
    const preferences = normalizeSessionRoutePreferences({
      ...get().preferences,
      ...patch,
    })
    saveSessionRoutePreferences(preferences)
    set({ preferences })
  },

  clearPreview: () => set({ preview: null }),

  routeFromDraft: async (draft) => {
    return get().routeFromPrompt(draft.text, extractDraftRouteRefs(draft))
  },

  routeFromPrompt: async (prompt, extraRefs = []) => {
    const { preferences } = get()
    if (!preferences.enabled) return null
    const trimmed = prompt.trim()
    const cleanRefs = extraRefs.filter((ref) => ref.trim().length > 0)
    if (!trimmed && cleanRefs.length === 0) return null

    set({ matching: true })
    try {
      const chat = useChatSessionStore.getState()
      const records = await loadRecords()
      let suggestion: SessionRouteSuggestionWithLlm = buildSessionRouteSuggestion(
        trimmed,
        records,
        {
          activeSessionId: chat.activeSessionId,
          autoApplyHighConfidence: preferences.autoApplyHighConfidence,
          extraRefs: cleanRefs,
        },
      )

      const affinityMode = loadSessionSweepPreferences().affinityMode
      const { client, project } = useWorkbenchStore.getState()
      if (affinityMode !== 'off' && client && project) {
        try {
          let runtime = syncAffinityLlmBudgetDay(loadSessionSweepRuntime())
          const judged = await client.judgeSessionAffinityRoute(project.projectId, {
            mode: affinityMode,
            callsUsedToday: runtime.affinityLlmCallsToday,
            prompt: trimmed || cleanRefs.join(' '),
            suggestion,
          })
          if (judged.calls > 0) {
            runtime = bumpAffinityLlmCalls(runtime, judged.calls)
            saveSessionSweepRuntime(runtime)
          }
          suggestion = refineRouteSuggestionWithJudgment(
            suggestion,
            judged.judgment,
            affinityMode,
            { autoApplyHighConfidence: preferences.autoApplyHighConfidence },
          )
        } catch (error) {
          console.error('[sessionRouteStore] affinity route judge failed', error)
        }
      }

      const targetHead = useChatSessionStore
        .getState()
        .heads.find((head) => head.id === suggestion.targetSessionId)
      const workspaceId = targetHead?.workspaceId
      if (workspaceId) {
        const { useSessionWorkspaceStore } = await import('./sessionWorkspaceStore')
        const docs = Object.values(useSessionWorkspaceStore.getState().docsByGraphId)
        for (const doc of docs) {
          const workspace = doc.workspaces.find((item) => item.id === workspaceId)
          if (workspace) {
            suggestion = { ...suggestion, workspaceTitle: workspace.title }
            break
          }
        }
      }

      if (suggestion.autoApply) {
        const ok = await get().applySuggestion(suggestion)
        if (ok) {
          set({ preview: null, lastApplied: suggestion })
          return suggestion
        }
      }

      set({ preview: suggestion })
      return suggestion
    } finally {
      set({ matching: false })
    }
  },

  applySuggestion: async (suggestion) => {
    const chat = useChatSessionStore.getState()
    const workbench = useWorkbenchStore.getState()
    const { locale, pushToast, chatMode } = workbench

    const previousSessionId = chat.activeSessionId
    const sourceDraft = cloneDraft(workbench.composerDraft)
    const carryDraft = hasDraftPayload(sourceDraft)

    try {
      if (
        suggestion.action === 'stay' ||
        (suggestion.action === 'switch' &&
          previousSessionId &&
          suggestion.targetSessionId === previousSessionId)
      ) {
        const normalized: SessionRouteSuggestionWithLlm = { ...suggestion, action: 'stay' }
        set({ preview: null, lastApplied: normalized })
        toastForApplied(normalized)
        return true
      }

      // Clear draft from the leaving session before switching so persistActiveSession
      // does not leave a stale copy behind.
      if (carryDraft) {
        workbench.setComposerDraft(emptyComposerDraft())
      }

      if (suggestion.action === 'switch') {
        await chat.switchSession(suggestion.targetSessionId)
        const targetDraft = cloneDraft(useWorkbenchStore.getState().composerDraft)
        if (carryDraft) {
          useWorkbenchStore.getState().setComposerDraft(mergeRoutedDraft(targetDraft, sourceDraft))
          useChatSessionStore.getState().schedulePersist()
        }
        if (previousSessionId) {
          lastUndoSnapshot = {
            previousSessionId,
            targetSessionId: suggestion.targetSessionId,
            action: 'switch',
            routedDraft: sourceDraft,
            previousTargetDraft: targetDraft,
          }
        }
        set({ preview: null, lastApplied: suggestion })
        toastForApplied(
          suggestion,
          previousSessionId ? () => void get().undoLastRoute() : undefined,
        )
        return true
      }

      if (suggestion.action === 'branch') {
        const childId = await chat.forkSession(
          suggestion.targetSessionId,
          suggestion.forkMessageId,
        )
        if (!childId) {
          if (carryDraft) {
            useWorkbenchStore.getState().setComposerDraft(sourceDraft)
          }
          pushToast({
            type: 'warning',
            message: getStoreMessage(locale, 'chat.sessionRoute.branchFailed'),
          })
          return false
        }
        if (carryDraft) {
          useWorkbenchStore.getState().setComposerDraft(sourceDraft)
          useChatSessionStore.getState().schedulePersist()
        }
        if (previousSessionId) {
          lastUndoSnapshot = {
            previousSessionId,
            targetSessionId: childId,
            action: 'branch',
            routedDraft: sourceDraft,
            previousTargetDraft: emptyComposerDraft(),
          }
        }
        set({ preview: null, lastApplied: suggestion })
        toastForApplied(
          suggestion,
          previousSessionId ? () => void get().undoLastRoute() : undefined,
        )
        return true
      }

      if (suggestion.action === 'new') {
        const createdId = await chat.createSession({
          seedWelcome: false,
          chatMode,
        })
        if (!createdId) {
          if (carryDraft) {
            useWorkbenchStore.getState().setComposerDraft(sourceDraft)
          }
          pushToast({
            type: 'warning',
            message: getStoreMessage(locale, 'chat.sessionRoute.applyFailed'),
          })
          return false
        }
        if (carryDraft) {
          useWorkbenchStore.getState().setComposerDraft(sourceDraft)
          useChatSessionStore.getState().schedulePersist()
        }
        const nextTitle =
          useChatSessionStore.getState().heads.find((item) => item.id === createdId)?.title ??
          getStoreMessage(locale, 'chat.sessionRoute.action.new')
        const applied: SessionRouteSuggestionWithLlm = {
          ...suggestion,
          targetSessionId: createdId,
          title: nextTitle,
        }
        if (previousSessionId) {
          lastUndoSnapshot = {
            previousSessionId,
            targetSessionId: createdId,
            action: 'new',
            routedDraft: sourceDraft,
            previousTargetDraft: emptyComposerDraft(),
          }
        }
        set({ preview: null, lastApplied: applied })
        toastForApplied(
          applied,
          previousSessionId ? () => void get().undoLastRoute() : undefined,
        )
        return true
      }

      if (carryDraft) {
        useWorkbenchStore.getState().setComposerDraft(sourceDraft)
      }
      return false
    } catch (error) {
      if (carryDraft) {
        useWorkbenchStore.getState().setComposerDraft(sourceDraft)
      }
      console.error('[sessionRoute] apply failed', error)
      pushToast({
        type: 'error',
        message: getStoreMessage(locale, 'chat.sessionRoute.applyFailed'),
      })
      return false
    }
  },

  undoLastRoute: async () => {
    const snapshot = lastUndoSnapshot
    if (!snapshot) return false
    lastUndoSnapshot = null

    const chat = useChatSessionStore.getState()
    const { locale, pushToast } = useWorkbenchStore.getState()
    try {
      // Restore target session's prior draft before leaving it.
      if (chat.activeSessionId === snapshot.targetSessionId) {
        useWorkbenchStore
          .getState()
          .setComposerDraft(
            snapshot.action === 'switch'
              ? cloneDraft(snapshot.previousTargetDraft)
              : emptyComposerDraft(),
          )
      }
      await chat.switchSession(snapshot.previousSessionId)
      if (hasDraftPayload(snapshot.routedDraft)) {
        useWorkbenchStore.getState().setComposerDraft(cloneDraft(snapshot.routedDraft))
        useChatSessionStore.getState().schedulePersist()
      }
      pushToast({
        type: 'info',
        message: getStoreMessage(locale, 'chat.sessionRoute.undone'),
        autoDismiss: 2500,
      })
      return true
    } catch (error) {
      console.error('[sessionRoute] undo failed', error)
      return false
    }
  },

  applyActionOverride: async (suggestion, action, targetSessionId) => {
    const target =
      targetSessionId ??
      (action === 'stay'
        ? useChatSessionStore.getState().activeSessionId ?? suggestion.targetSessionId
        : suggestion.targetSessionId)
    const alt = suggestion.alternatives.find((item) => item.sessionId === target)
    const next: SessionRouteSuggestionWithLlm = {
      ...suggestion,
      action,
      targetSessionId: target,
      title: alt?.title ?? suggestion.title,
      forkMessageId: alt?.forkMessageId ?? suggestion.forkMessageId,
      autoApply: false,
    }
    return get().applySuggestion(next)
  },
}))
