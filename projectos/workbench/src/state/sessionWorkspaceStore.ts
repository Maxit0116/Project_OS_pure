import type {
  SessionWorkspaceDoc,
  SessionWorkspaceMutation,
  SessionWorkspacePlan,
  SessionWorkspacePlanItem,
  SessionWorkspacePrefs,
} from '@contracts/index'
import { refineSessionWorkspacePlanForAffinityMode } from '@contracts/index'
import { create } from 'zustand'
import {
  loadSessionWorkspaceFocus,
  loadSessionWorkspacePreferences,
  saveSessionWorkspaceFocus,
  saveSessionWorkspacePreferences,
} from '../preferences/sessionWorkspace'
import { loadSessionSweepPreferences } from '../preferences/sessionSweep'
import { useWorkbenchStore } from './workbenchStore'

interface SessionWorkspaceStore {
  preferences: SessionWorkspacePrefs
  docsByGraphId: Record<string, SessionWorkspaceDoc>
  focusByGraphId: Record<string, string | null>
  pendingPlan: SessionWorkspacePlan | null
  matchSuggestion: SessionWorkspacePlanItem | null
  loading: boolean
  setPreferences: (patch: Partial<SessionWorkspacePrefs>) => Promise<void>
  loadForProject: () => Promise<void>
  loadGraph: (graphId: string) => Promise<SessionWorkspaceDoc | null>
  mutate: (graphId: string, mutation: SessionWorkspaceMutation) => Promise<SessionWorkspaceDoc | null>
  mergeGraphs: (fromGraphId: string, toGraphId: string) => Promise<void>
  setFocusWorkspace: (graphId: string, workspaceId: string | null) => void
  suggest: (graphId: string) => Promise<SessionWorkspacePlan | null>
  applyPlan: (graphId: string, acceptedIds: string[]) => Promise<void>
  dismissPlan: () => void
  matchSession: (sessionId: string) => Promise<SessionWorkspacePlanItem | null>
  acceptMatch: () => Promise<void>
  dismissMatch: () => void
}

export const useSessionWorkspaceStore = create<SessionWorkspaceStore>((set, get) => ({
  preferences: loadSessionWorkspacePreferences(),
  docsByGraphId: {},
  focusByGraphId: {},
  pendingPlan: null,
  matchSuggestion: null,
  loading: false,

  setPreferences: async (patch) => {
    const preferences = {
      ...get().preferences,
      ...patch,
    }
    saveSessionWorkspacePreferences(preferences)
    set({ preferences })
    const { client, project } = useWorkbenchStore.getState()
    if (!client || !project) return
    const saved = await client.setSessionWorkspacePrefs(project.projectId, preferences)
    saveSessionWorkspacePreferences(saved)
    set({ preferences: saved })
  },

  loadForProject: async () => {
    const { client, project } = useWorkbenchStore.getState()
    if (!client || !project) return
    set({
      loading: true,
      focusByGraphId: loadSessionWorkspaceFocus(project.projectId),
    })
    try {
      const prefs = await client.getSessionWorkspacePrefs(project.projectId)
      saveSessionWorkspacePreferences(prefs)
      const docs = await client.listSessionWorkspaceDocs(project.projectId)
      const docsByGraphId: Record<string, SessionWorkspaceDoc> = {}
      for (const doc of docs) docsByGraphId[doc.graphId] = doc
      set({ preferences: prefs, docsByGraphId, loading: false })
    } catch (error) {
      console.error('[sessionWorkspaceStore] load failed', error)
      set({ loading: false })
    }
  },

  loadGraph: async (graphId) => {
    const { client, project } = useWorkbenchStore.getState()
    if (!client || !project) return null
    const doc = await client.getSessionWorkspaceDoc(project.projectId, graphId)
    set({ docsByGraphId: { ...get().docsByGraphId, [graphId]: doc } })
    return doc
  },

  mutate: async (graphId, mutation) => {
    const { client, project } = useWorkbenchStore.getState()
    if (!client || !project) return null
    const doc = await client.mutateSessionWorkspace(project.projectId, graphId, mutation)
    set({ docsByGraphId: { ...get().docsByGraphId, [graphId]: doc } })
    const { useChatSessionStore } = await import('./chatSessionStore')
    const index = await client.getChatSessionIndex(project.projectId)
    useChatSessionStore.setState({ heads: index.heads, pinnedIds: index.pinnedIds })
    return doc
  },

  mergeGraphs: async (fromGraphId, toGraphId) => {
    const { client, project } = useWorkbenchStore.getState()
    if (!client || !project) return
    const doc = await client.mergeSessionWorkspaceGraphs(
      project.projectId,
      fromGraphId,
      toGraphId,
    )
    const next = { ...get().docsByGraphId, [toGraphId]: doc }
    delete next[fromGraphId]
    set({ docsByGraphId: next })
  },

  setFocusWorkspace: (graphId, workspaceId) => {
    const focusByGraphId = { ...get().focusByGraphId, [graphId]: workspaceId }
    set({ focusByGraphId })
    const projectId = useWorkbenchStore.getState().project?.projectId
    if (projectId) saveSessionWorkspaceFocus(projectId, focusByGraphId)
  },

  suggest: async (graphId) => {
    const { client, project } = useWorkbenchStore.getState()
    if (!client || !project) return null
    if (!get().preferences.autoOrganizeEnabled) return null
    const raw = await client.suggestSessionWorkspaces(project.projectId, graphId)
    const plan = refineSessionWorkspacePlanForAffinityMode(
      raw,
      loadSessionSweepPreferences().affinityMode,
    )
    set({ pendingPlan: plan.items.length > 0 ? plan : null })
    return plan
  },

  applyPlan: async (graphId, acceptedIds) => {
    const plan = get().pendingPlan
    const { client, project } = useWorkbenchStore.getState()
    if (!plan || !client || !project) return
    const doc = await client.applySuggestedSessionWorkspaces(
      project.projectId,
      graphId,
      plan,
      acceptedIds,
    )
    set({
      docsByGraphId: { ...get().docsByGraphId, [graphId]: doc },
      pendingPlan: null,
    })
    const index = await client.getChatSessionIndex(project.projectId)
    const { useChatSessionStore } = await import('./chatSessionStore')
    useChatSessionStore.setState({ heads: index.heads, pinnedIds: index.pinnedIds })
  },

  dismissPlan: () => set({ pendingPlan: null }),

  matchSession: async (sessionId) => {
    const { client, project } = useWorkbenchStore.getState()
    if (!client || !project) return null
    const { useChatSessionStore } = await import('./chatSessionStore')
    const head = useChatSessionStore.getState().heads.find((item) => item.id === sessionId)
    if (head?.workspaceId || head?.classification === 'misc') {
      set({ matchSuggestion: null })
      return null
    }
    const suggestion = await client.matchChatSessionToWorkspace(project.projectId, sessionId)
    set({ matchSuggestion: suggestion })
    return suggestion
  },

  acceptMatch: async () => {
    const suggestion = get().matchSuggestion
    if (!suggestion?.targetWorkspaceId || suggestion.sessionIds.length === 0) {
      set({ matchSuggestion: null })
      return
    }
    const { useChatSessionStore } = await import('./chatSessionStore')
    const sessionId = suggestion.sessionIds[0]!
    const head = useChatSessionStore.getState().heads.find((item) => item.id === sessionId)
    const graphId = head?.graphId
    if (!graphId) {
      set({ matchSuggestion: null })
      return
    }
    await get().mutate(graphId, {
      op: 'moveMembers',
      sessionIds: suggestion.sessionIds,
      toWorkspaceId: suggestion.targetWorkspaceId,
    })
    set({ matchSuggestion: null })
  },

  dismissMatch: () => set({ matchSuggestion: null }),
}))
