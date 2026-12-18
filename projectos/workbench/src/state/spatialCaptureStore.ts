import { create } from 'zustand'
import type {
  SpatialCaptureFolder,
  SpatialCapturePlacement,
  SpatialCaptureSession,
  SpatialCaptureSessionHead,
} from '@contracts/spatial-capture-session'
import { partitionSpatialCaptures } from '@contracts/spatial-capture-session'
import type { CaptureActivity } from '../components/SpatialCaptures/captureSessionActivity'
import { useChatSessionStore } from './chatSessionStore'
import { useWorkbenchStore } from './workbenchStore'

export type CaptureView =
  | { kind: 'all' }
  | { kind: 'ungrouped' }
  | { kind: 'working' }
  | { kind: 'folder'; folderId: string }

interface ActionResult {
  ok: boolean
  error?: string
}

interface SpatialCaptureStore {
  heads: SpatialCaptureSessionHead[]
  folders: SpatialCaptureFolder[]
  activeSessionId: string | null
  activeSession: SpatialCaptureSession | null
  activeView: CaptureView
  /** Mirrors `activeView.folderId` when viewing a folder (null otherwise). */
  drillFolderId: string | null
  selectedSessionIds: string[]
  lastSelectedSessionId: string | null
  expandedFolderIds: Record<string, boolean>
  activities: Record<string, CaptureActivity>
  loading: boolean
  error: string | null

  loadHeads: () => Promise<void>
  openSession: (sessionId: string) => Promise<void>
  closeSession: () => void
  refreshActiveSession: () => Promise<void>
  deleteSession: (sessionId: string) => Promise<ActionResult>
  deleteSessions: (sessionIds: string[]) => Promise<ActionResult>
  upsertActiveSession: (session: SpatialCaptureSession) => Promise<void>
  placeSession: (
    sessionId: string,
    placement: SpatialCapturePlacement,
  ) => Promise<ActionResult>
  createFolder: (name: string) => Promise<ActionResult & { folder?: SpatialCaptureFolder }>
  createFolderWithSessions: (
    name: string,
    sessionIds: string[],
  ) => Promise<ActionResult & { folder?: SpatialCaptureFolder }>
  moveSessionsToFolder: (sessionIds: string[], folderId: string) => Promise<ActionResult>
  moveSessionsToUngrouped: (sessionIds: string[]) => Promise<ActionResult>
  deleteFolder: (
    folderId: string,
    options?: { cascade?: boolean },
  ) => Promise<ActionResult>
  renameFolder: (folderId: string, name: string) => Promise<ActionResult>
  mergeFolders: (
    sourceFolderId: string,
    targetFolderId: string,
    options?: { name?: string },
  ) => Promise<ActionResult>
  setActiveView: (view: CaptureView) => void
  setDrillFolderId: (folderId: string | null) => void
  toggleSelectSession: (sessionId: string) => void
  selectSessionRange: (orderedIds: string[], targetId: string) => void
  clearSelection: () => void
  toggleFolderExpanded: (folderId: string) => void
  setFolderExpanded: (folderId: string, expanded: boolean) => void
  collapseAllFolders: () => void
  setActivities: (activities: Record<string, CaptureActivity>) => void
}

export const useSpatialCaptureStore = create<SpatialCaptureStore>((set, get) => ({
  heads: [],
  folders: [],
  activeSessionId: null,
  activeSession: null,
  activeView: { kind: 'all' },
  drillFolderId: null,
  selectedSessionIds: [],
  lastSelectedSessionId: null,
  expandedFolderIds: {},
  activities: {},
  loading: false,
  error: null,

  loadHeads: async () => {
    const { client, project } = useWorkbenchStore.getState()
    if (!client || !project) {
      set({
        heads: [],
        folders: [],
        selectedSessionIds: [],
        lastSelectedSessionId: null,
        loading: false,
      })
      return
    }
    set({ loading: true, error: null })
    try {
      const [heads, folders] = await Promise.all([
        client.listSpatialCaptureSessions(project.projectId),
        client.listSpatialCaptureFolders(project.projectId),
      ])
      const headIds = new Set(heads.map((head) => head.id))
      const currentView = get().activeView
      const nextView: CaptureView =
        currentView.kind === 'folder' &&
        !folders.some((folder) => folder.id === currentView.folderId)
          ? { kind: 'all' }
          : currentView
      const nextSelected = get().selectedSessionIds.filter((id) => headIds.has(id))
      const folderIdSet = new Set(folders.map((folder) => folder.id))
      const nextExpanded: Record<string, boolean> = {}
      for (const [id, isExpanded] of Object.entries(get().expandedFolderIds)) {
        if (isExpanded && folderIdSet.has(id)) nextExpanded[id] = true
      }
      set({
        heads,
        folders,
        loading: false,
        activeView: nextView,
        drillFolderId: nextView.kind === 'folder' ? nextView.folderId : null,
        selectedSessionIds: nextSelected,
        lastSelectedSessionId:
          nextSelected.length > 0 ? get().lastSelectedSessionId : null,
        expandedFolderIds: nextExpanded,
      })
    } catch (error) {
      set({
        loading: false,
        error: error instanceof Error ? error.message : 'Failed to load captures',
      })
    }
  },

  openSession: async (sessionId) => {
    const { client, project } = useWorkbenchStore.getState()
    if (!client || !project) return
    set({ loading: true, error: null })
    try {
      const session = await client.getSpatialCaptureSession(
        project.projectId,
        sessionId,
      )
      if (!session) {
        set({ loading: false, error: 'Capture session not found' })
        return
      }
      set({
        activeSessionId: sessionId,
        activeSession: session,
        loading: false,
      })
      useChatSessionStore.getState().setCanvasOverlay('spatial')
    } catch (error) {
      set({
        loading: false,
        error: error instanceof Error ? error.message : 'Failed to open capture',
      })
    }
  },

  closeSession: () => {
    set({ activeSessionId: null, activeSession: null })
    const overlay = useChatSessionStore.getState().canvasOverlay
    if (overlay === 'spatial') {
      useChatSessionStore.getState().setCanvasOverlay('none')
    }
  },

  refreshActiveSession: async () => {
    const { activeSessionId } = get()
    const { client, project } = useWorkbenchStore.getState()
    if (!activeSessionId || !client || !project) return
    const session = await client.getSpatialCaptureSession(
      project.projectId,
      activeSessionId,
    )
    if (session) set({ activeSession: session })
  },

  deleteSession: async (sessionId) => {
    const { client, project } = useWorkbenchStore.getState()
    if (!client || !project) return { ok: false, error: 'No workspace' }
    try {
      await client.deleteSpatialCaptureSession(project.projectId, sessionId)
      if (get().activeSessionId === sessionId) {
        get().closeSession()
      }
      await get().loadHeads()
      return { ok: true }
    } catch (error) {
      return {
        ok: false,
        error: error instanceof Error ? error.message : 'Delete failed',
      }
    }
  },

  deleteSessions: async (sessionIds) => {
    const { client, project } = useWorkbenchStore.getState()
    if (!client || !project) return { ok: false, error: 'No workspace' }
    const unique = [...new Set(sessionIds)]
    if (unique.length === 0) return { ok: true }
    let firstError: string | undefined
    for (const sessionId of unique) {
      try {
        await client.deleteSpatialCaptureSession(project.projectId, sessionId)
        if (get().activeSessionId === sessionId) {
          get().closeSession()
        }
      } catch (error) {
        if (!firstError) {
          firstError = error instanceof Error ? error.message : 'Delete failed'
        }
      }
    }
    set({ selectedSessionIds: [], lastSelectedSessionId: null })
    await get().loadHeads()
    return firstError ? { ok: false, error: firstError } : { ok: true }
  },

  upsertActiveSession: async (session) => {
    const { client, project } = useWorkbenchStore.getState()
    if (!client || !project) return
    const saved = await client.upsertSpatialCaptureSession(
      project.projectId,
      session,
    )
    set({ activeSession: saved, activeSessionId: saved.id })
    await get().loadHeads()
  },

  placeSession: async (sessionId, placement) => {
    const { client, project } = useWorkbenchStore.getState()
    if (!client || !project) return { ok: false, error: 'No workspace' }
    try {
      await client.placeSpatialCaptureSession(
        project.projectId,
        sessionId,
        placement,
      )
      await get().loadHeads()
      return { ok: true }
    } catch (error) {
      return {
        ok: false,
        error: error instanceof Error ? error.message : 'Place failed',
      }
    }
  },

  createFolder: async (name) => {
    const { client, project } = useWorkbenchStore.getState()
    if (!client || !project) return { ok: false, error: 'No workspace' }
    try {
      const folder = await client.createSpatialCaptureFolder(project.projectId, name)
      await get().loadHeads()
      return { ok: true, folder }
    } catch (error) {
      return {
        ok: false,
        error: error instanceof Error ? error.message : 'Create folder failed',
      }
    }
  },

  createFolderWithSessions: async (name, sessionIds) => {
    const { client, project } = useWorkbenchStore.getState()
    if (!client || !project) return { ok: false, error: 'No workspace' }
    const unique = [...new Set(sessionIds)]
    try {
      const folder = await client.createSpatialCaptureFolder(project.projectId, name)
      for (const sessionId of unique) {
        await client.placeSpatialCaptureSession(project.projectId, sessionId, {
          mode: 'join_folder',
          folderId: folder.id,
          title: '',
        })
      }
      set({ selectedSessionIds: [], lastSelectedSessionId: null })
      await get().loadHeads()
      return { ok: true, folder }
    } catch (error) {
      await get().loadHeads()
      return {
        ok: false,
        error: error instanceof Error ? error.message : 'Create folder failed',
      }
    }
  },

  moveSessionsToFolder: async (sessionIds, folderId) => {
    const { client, project } = useWorkbenchStore.getState()
    if (!client || !project) return { ok: false, error: 'No workspace' }
    const unique = [...new Set(sessionIds)]
    if (unique.length === 0) return { ok: true }
    let firstError: string | undefined
    for (const sessionId of unique) {
      try {
        await client.placeSpatialCaptureSession(project.projectId, sessionId, {
          mode: 'join_folder',
          folderId,
          title: '',
        })
      } catch (error) {
        if (!firstError) {
          firstError = error instanceof Error ? error.message : 'Move failed'
        }
      }
    }
    set({ selectedSessionIds: [], lastSelectedSessionId: null })
    await get().loadHeads()
    return firstError ? { ok: false, error: firstError } : { ok: true }
  },

  moveSessionsToUngrouped: async (sessionIds) => {
    const { client, project } = useWorkbenchStore.getState()
    if (!client || !project) return { ok: false, error: 'No workspace' }
    const unique = [...new Set(sessionIds)]
    if (unique.length === 0) return { ok: true }
    const heads = get().heads
    let firstError: string | undefined
    for (const sessionId of unique) {
      const head = heads.find((item) => item.id === sessionId)
      try {
        await client.placeSpatialCaptureSession(project.projectId, sessionId, {
          mode: 'misc',
          title: head?.title?.trim() || '',
        })
      } catch (error) {
        if (!firstError) {
          firstError = error instanceof Error ? error.message : 'Move failed'
        }
      }
    }
    set({ selectedSessionIds: [], lastSelectedSessionId: null })
    await get().loadHeads()
    return firstError ? { ok: false, error: firstError } : { ok: true }
  },

  deleteFolder: async (folderId, options) => {
    const { client, project } = useWorkbenchStore.getState()
    if (!client || !project) return { ok: false, error: 'No workspace' }
    try {
      await client.deleteSpatialCaptureFolder(project.projectId, folderId, {
        cascade: options?.cascade ?? false,
      })
      const view = get().activeView
      if (view.kind === 'folder' && view.folderId === folderId) {
        set({ activeView: { kind: 'all' }, drillFolderId: null })
      }
      await get().loadHeads()
      return { ok: true }
    } catch (error) {
      return {
        ok: false,
        error: error instanceof Error ? error.message : 'Delete folder failed',
      }
    }
  },

  renameFolder: async (folderId, name) => {
    const { client, project } = useWorkbenchStore.getState()
    if (!client || !project) return { ok: false, error: 'No workspace' }
    try {
      await client.renameSpatialCaptureFolder(project.projectId, folderId, name)
      await get().loadHeads()
      return { ok: true }
    } catch (error) {
      return {
        ok: false,
        error: error instanceof Error ? error.message : 'Rename failed',
      }
    }
  },

  mergeFolders: async (sourceFolderId, targetFolderId, options) => {
    const { client, project } = useWorkbenchStore.getState()
    if (!client || !project) return { ok: false, error: 'No workspace' }
    try {
      await client.mergeSpatialCaptureFolders(
        project.projectId,
        sourceFolderId,
        targetFolderId,
        options ?? {},
      )
      const view = get().activeView
      if (view.kind === 'folder' && view.folderId === sourceFolderId) {
        set({
          activeView: { kind: 'folder', folderId: targetFolderId },
          drillFolderId: targetFolderId,
        })
      }
      await get().loadHeads()
      return { ok: true }
    } catch (error) {
      return {
        ok: false,
        error: error instanceof Error ? error.message : 'Merge folders failed',
      }
    }
  },

  setActiveView: (view) =>
    set({
      activeView: view,
      drillFolderId: view.kind === 'folder' ? view.folderId : null,
      selectedSessionIds: [],
      lastSelectedSessionId: null,
      expandedFolderIds: {},
    }),

  setDrillFolderId: (folderId) =>
    get().setActiveView(
      folderId ? { kind: 'folder', folderId } : { kind: 'all' },
    ),

  toggleSelectSession: (sessionId) =>
    set((state) => {
      const exists = state.selectedSessionIds.includes(sessionId)
      const next = exists
        ? state.selectedSessionIds.filter((id) => id !== sessionId)
        : [...state.selectedSessionIds, sessionId]
      return {
        selectedSessionIds: next,
        lastSelectedSessionId: next.length > 0 ? sessionId : null,
      }
    }),

  selectSessionRange: (orderedIds, targetId) =>
    set((state) => {
      const anchor = state.lastSelectedSessionId
      if (!anchor) {
        return {
          selectedSessionIds: [targetId],
          lastSelectedSessionId: targetId,
        }
      }
      const start = orderedIds.indexOf(anchor)
      const end = orderedIds.indexOf(targetId)
      if (start === -1 || end === -1) {
        return {
          selectedSessionIds: [...new Set([...state.selectedSessionIds, targetId])],
          lastSelectedSessionId: targetId,
        }
      }
      const [lo, hi] = start < end ? [start, end] : [end, start]
      const slice = orderedIds.slice(lo, hi + 1)
      return {
        selectedSessionIds: [...new Set([...state.selectedSessionIds, ...slice])],
        lastSelectedSessionId: targetId,
      }
    }),

  clearSelection: () =>
    set({ selectedSessionIds: [], lastSelectedSessionId: null }),

  toggleFolderExpanded: (folderId) =>
    set((state) => {
      const next = { ...state.expandedFolderIds }
      if (next[folderId]) delete next[folderId]
      else next[folderId] = true
      return { expandedFolderIds: next }
    }),

  setFolderExpanded: (folderId, expanded) =>
    set((state) => {
      const next = { ...state.expandedFolderIds }
      if (expanded) next[folderId] = true
      else delete next[folderId]
      return { expandedFolderIds: next }
    }),

  collapseAllFolders: () => set({ expandedFolderIds: {} }),

  setActivities: (activities) => set({ activities }),
}))

export function selectPartitionedCaptures(state: SpatialCaptureStore) {
  return partitionSpatialCaptures(state.heads, state.folders)
}
