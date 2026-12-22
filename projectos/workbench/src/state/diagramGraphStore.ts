import { create } from 'zustand'
import type {
  DiagramArtifact,
  DiagramArtifactMeta,
  DiagramNoteBlock,
  DiagramNotesDocument,
  DiagramSkillPackStatus,
  DiagramVisualTypeHint,
} from '@contracts/index'
import {
  emptyDiagramNotes,
  looksLikeWireframePackRequest,
  notesDocumentHasContent,
} from '@contracts/index'
import { useChatSessionStore } from './chatSessionStore'
import { useWorkbenchStore } from './workbenchStore'

export type DiagramSurfaceMode = 'diagram' | 'wireframe'

export type DiagramPendingSummary = {
  artifactId: string
  title: string
  visualType: string
  prompt: string
  source: 'overlay' | 'chat'
  /** Present when visualType is ui-wireframe. */
  packId?: string
}

/** Mutual-exclusive bookmark sheet above the prompt dock (Loop GoalComposer pattern). */
export type DiagramComposerSheet =
  | 'none'
  | 'activity'
  | 'details'
  /** Wireframe-only: gaps notebook + filter. */
  | 'gaps'
  /** Wireframe-only: view mode + pack lifecycle actions (replaces stage toolbar). */
  | 'actions'

export type DiagramRegenerateConfirm = {
  previousId: string
  prompt: string
  source: 'overlay' | 'chat'
}

function metaFromArtifact(artifact: DiagramArtifact): DiagramArtifactMeta {
  return {
    id: artifact.id,
    title: artifact.title,
    visualType: artifact.visualType,
    prompt: artifact.prompt,
    createdAt: artifact.createdAt,
    sourceSessionId: artifact.sourceSessionId ?? null,
    htmlRelPath: artifact.htmlRelPath,
    styleProfile: artifact.styleProfile,
    ...(artifact.origin ? { origin: artifact.origin } : {}),
    hasNotes: artifact.hasNotes,
    notesUpdatedAt: artifact.notesUpdatedAt,
    ...(artifact.isFallbackMock
      ? {
          isFallbackMock: true,
          fallbackReason: artifact.fallbackReason,
        }
      : {}),
  }
}

/** Where the Diagram overlay's "back" breadcrumb should return to. */
export type DiagramReturnTarget = 'agent-flow' | null

export type DiagramPreviewEntry = {
  html: string
  notes: DiagramNotesDocument
}

interface DiagramGraphStore {
  artifacts: DiagramArtifactMeta[]
  currentArtifactId: string | null
  currentHtml: string | null
  currentNotes: DiagramNotesDocument | null
  /** Recently loaded HTML+notes for instant left/right stage paging. */
  previewCache: Record<string, DiagramPreviewEntry>
  composerDraft: string
  typeHint: DiagramVisualTypeHint
  /** When true and a diagram is selected, submit refines the current diagram incrementally. */
  refineMode: boolean
  /** diagram = architecture HTML; wireframe = Screen Pack hosted in this overlay */
  surfaceMode: DiagramSurfaceMode
  composerSheet: DiagramComposerSheet
  busy: boolean
  /**
   * Bumped by cancelGenerate so late generate() results are ignored after Stop.
   */
  generateEpoch: number
  ensuring: boolean
  notesSaving: boolean
  error: string | null
  skillStatus: DiagramSkillPackStatus | null
  /** True when DEV sample mode is currently driving this store. */
  sampleMode: boolean
  styleChosen: boolean
  pendingSummary: DiagramPendingSummary | null
  regenerateConfirm: DiagramRegenerateConfirm | null
  /** Set when the overlay was opened from another surface so the header can offer "back". */
  returnTo: DiagramReturnTarget

  setReturnTo: (target: DiagramReturnTarget) => void
  /**
   * Add a diagram that was generated in the background (agent-initiated) to the list and
   * preview cache. Never opens the overlay or steals focus, unlike `presentArtifact`.
   */
  registerArtifact: (artifact: DiagramArtifact) => void
  setComposerDraft: (value: string) => void
  setTypeHint: (hint: DiagramVisualTypeHint) => void
  setRefineMode: (enabled: boolean) => void
  toggleRefineMode: () => void
  setSurfaceMode: (mode: DiagramSurfaceMode) => void
  enterWireframeMode: () => void
  toggleComposerSheet: (sheet: Exclude<DiagramComposerSheet, 'none'>) => void
  clearError: () => void
  clearPendingSummary: () => void
  beginNewDiagram: () => void
  presentArtifact: (artifact: DiagramArtifact, source?: 'overlay' | 'chat') => void
  selectArtifact: (
    id: string,
    opts?: { preserveComposerSheet?: boolean },
  ) => Promise<void>
  /** Prefetch HTML+notes into previewCache without changing the current selection. */
  warmupArtifact: (id: string) => Promise<void>
  deleteArtifact: (id: string) => Promise<boolean>
  loadForWorkspace: () => Promise<void>
  ensureSkill: () => Promise<void>
  /** Ensures the single unified Project OS style (legacy dual-choice removed). */
  ensureUnifiedStyle: () => Promise<void>
  generate: (source?: 'overlay' | 'chat') => Promise<DiagramArtifact | null>
  /** Soft-cancel in-flight generate: settles busy UI; late results ignored. */
  cancelGenerate: () => void
  /** Opens keep/clear dialog when notes exist; otherwise regenerates immediately. */
  requestRegenerate: () => void
  cancelRegenerateConfirm: () => void
  confirmRegenerate: (keepNotes: boolean) => Promise<void>
  regenerate: (opts?: { keepNotes?: boolean }) => Promise<void>
  saveNotes: (blocks: DiagramNoteBlock[], forDiagramId?: string) => Promise<void>
  clear: () => void
}

function rememberPreview(
  cache: Record<string, DiagramPreviewEntry>,
  id: string,
  html: string,
  notes: DiagramNotesDocument,
): Record<string, DiagramPreviewEntry> {
  return { ...cache, [id]: { html, notes } }
}

function shouldGenerateWireframe(typeHint: DiagramVisualTypeHint, draft: string): boolean {
  if (typeHint === 'ui-wireframe') return true
  if (typeHint !== 'auto') return false
  return looksLikeWireframePackRequest(draft)
}

export const useDiagramGraphStore = create<DiagramGraphStore>((set, get) => ({
  artifacts: [],
  currentArtifactId: null,
  currentHtml: null,
  currentNotes: null,
  previewCache: {},
  composerDraft: '',
  typeHint: 'auto',
  refineMode: false,
  surfaceMode: 'diagram',
  composerSheet: 'none',
  busy: false,
  generateEpoch: 0,
  ensuring: false,
  notesSaving: false,
  error: null,
  skillStatus: null,
  sampleMode: false,
  styleChosen: false,
  pendingSummary: null,
  regenerateConfirm: null,
  returnTo: null,

  setReturnTo: (target) => set({ returnTo: target }),
  registerArtifact: (artifact) => {
    const notes = artifact.notes ?? emptyDiagramNotes(artifact.id)
    set({
      previewCache: rememberPreview(get().previewCache, artifact.id, artifact.html, notes),
      artifacts: [
        metaFromArtifact({ ...artifact, notes }),
        ...get().artifacts.filter((item) => item.id !== artifact.id),
      ],
    })
  },
  setComposerDraft: (value) => set({ composerDraft: value }),
  setRefineMode: (enabled) => set({ refineMode: enabled }),
  toggleRefineMode: () => set((state) => ({ refineMode: !state.refineMode })),
  setTypeHint: (hint) =>
    set((state) => {
      const surfaceMode = hint === 'ui-wireframe' ? 'wireframe' : 'diagram'
      const wireframeOnly =
        state.composerSheet === 'gaps' || state.composerSheet === 'actions'
      return {
        typeHint: hint,
        surfaceMode,
        ...(surfaceMode !== 'wireframe' && wireframeOnly
          ? { composerSheet: 'none' as const }
          : {}),
      }
    }),
  setSurfaceMode: (mode) =>
    set((state) => {
      const wireframeOnly =
        state.composerSheet === 'gaps' || state.composerSheet === 'actions'
      return {
        surfaceMode: mode,
        ...(mode === 'wireframe' ? { typeHint: 'ui-wireframe' as const } : {}),
        ...(mode !== 'wireframe' && wireframeOnly
          ? { composerSheet: 'none' as const }
          : {}),
      }
    }),
  enterWireframeMode: () => {
    set({ surfaceMode: 'wireframe', typeHint: 'ui-wireframe' })
    useChatSessionStore.getState().setDiagramGraphOpen(true)
  },
  toggleComposerSheet: (sheet) =>
    set((state) => ({
      composerSheet: state.composerSheet === sheet ? 'none' : sheet,
    })),
  clearError: () => set({ error: null }),
  clearPendingSummary: () => set({ pendingSummary: null }),

  beginNewDiagram: () => {
    set({
      currentArtifactId: null,
      currentHtml: null,
      currentNotes: null,
      composerDraft: '',
      refineMode: false,
      error: null,
      composerSheet: 'none',
      regenerateConfirm: null,
      surfaceMode: get().typeHint === 'ui-wireframe' ? 'wireframe' : 'diagram',
    })
  },

  presentArtifact: (artifact, source = 'overlay') => {
    const notes = artifact.notes ?? emptyDiagramNotes(artifact.id)
    set({
      currentArtifactId: artifact.id,
      currentHtml: artifact.html,
      currentNotes: notes,
      previewCache: rememberPreview(get().previewCache, artifact.id, artifact.html, notes),
      artifacts: [
        metaFromArtifact({ ...artifact, notes }),
        ...get().artifacts.filter((item) => item.id !== artifact.id),
      ],
      pendingSummary: {
        artifactId: artifact.id,
        title: artifact.title,
        visualType: artifact.visualType,
        prompt: artifact.prompt,
        source,
      },
      error: null,
      regenerateConfirm: null,
    })
    useChatSessionStore.getState().setDiagramGraphOpen(true)
  },

  selectArtifact: async (id, opts) => {
    const cached = get().previewCache[id]
    const nextSheet = opts?.preserveComposerSheet ? get().composerSheet : 'details'
    if (cached) {
      set({
        currentArtifactId: id,
        currentHtml: cached.html,
        currentNotes: cached.notes,
        error: null,
        composerSheet: nextSheet,
      })
      if (get().sampleMode) return
    }
    if (get().sampleMode) return
    const { useDiagramGraphSampleStore } = await import(
      '../components/DiagramGraph/sample/diagramGraphSampleStore'
    )
    if (useDiagramGraphSampleStore.getState().enabled) return
    const { client, project } = useWorkbenchStore.getState()
    if (!client || !project) return
    try {
      const artifact = await client.getDiagram(project.projectId, id)
      if (!artifact) {
        set({ error: 'Diagram not found' })
        return
      }
      const notes = artifact.notes ?? emptyDiagramNotes(artifact.id)
      set({
        currentArtifactId: artifact.id,
        currentHtml: artifact.html,
        currentNotes: notes,
        previewCache: rememberPreview(get().previewCache, artifact.id, artifact.html, notes),
        artifacts: get().artifacts.map((item) =>
          item.id === artifact.id ? metaFromArtifact({ ...artifact, notes }) : item,
        ),
        error: null,
        composerSheet: opts?.preserveComposerSheet ? get().composerSheet : 'details',
      })
    } catch (error) {
      set({ error: error instanceof Error ? error.message : String(error) })
    }
  },

  warmupArtifact: async (id) => {
    if (!id || get().previewCache[id]) return
    const { useDiagramGraphSampleStore } = await import(
      '../components/DiagramGraph/sample/diagramGraphSampleStore'
    )
    if (useDiagramGraphSampleStore.getState().enabled) return
    const { client, project } = useWorkbenchStore.getState()
    if (!client || !project) return
    try {
      const artifact = await client.getDiagram(project.projectId, id)
      if (!artifact) return
      const notes = artifact.notes ?? emptyDiagramNotes(artifact.id)
      set({
        previewCache: rememberPreview(get().previewCache, artifact.id, artifact.html, notes),
        artifacts: get().artifacts.map((item) =>
          item.id === artifact.id ? metaFromArtifact({ ...artifact, notes }) : item,
        ),
      })
    } catch {
      // Prefetch is best-effort; swipe can still commit and load on demand.
    }
  },

  deleteArtifact: async (id) => {
    const { useDiagramGraphSampleStore } = await import(
      '../components/DiagramGraph/sample/diagramGraphSampleStore'
    )
    if (useDiagramGraphSampleStore.getState().enabled) {
      useWorkbenchStore.getState().pushToast({
        type: 'info',
        message: 'Sample mode only — this action does not call the backend.',
      })
      return false
    }
    const { client, project } = useWorkbenchStore.getState()
    if (!client || !project) return false
    try {
      const ok = await client.deleteDiagram(project.projectId, id)
      if (!ok) return false
      const nextArtifacts = get().artifacts.filter((item) => item.id !== id)
      const wasCurrent = get().currentArtifactId === id
      const { [id]: _removed, ...restCache } = get().previewCache
      set({
        artifacts: nextArtifacts,
        previewCache: restCache,
        ...(wasCurrent
          ? {
              currentArtifactId: nextArtifacts[0]?.id ?? null,
              currentHtml: null,
              currentNotes: null,
            }
          : {}),
      })
      if (wasCurrent && nextArtifacts[0]) {
        await get().selectArtifact(nextArtifacts[0].id)
      }
      return true
    } catch (error) {
      set({ error: error instanceof Error ? error.message : String(error) })
      return false
    }
  },

  loadForWorkspace: async () => {
    const { useDiagramGraphSampleStore } = await import(
      '../components/DiagramGraph/sample/diagramGraphSampleStore'
    )
    if (useDiagramGraphSampleStore.getState().enabled) return
    const { client, project } = useWorkbenchStore.getState()
    if (!client || !project) {
      get().clear()
      return
    }
    try {
      const [index, status] = await Promise.all([
        client.getDiagramIndex(project.projectId),
        client.getDiagramSkillPackStatus(project.projectId),
      ])
      const currentId = get().currentArtifactId
      const stillThere = index.artifacts.some((item) => item.id === currentId)
      set({
        artifacts: index.artifacts,
        styleChosen: index.styleProfileChosen,
        skillStatus: status,
        currentArtifactId: stillThere ? currentId : index.artifacts[0]?.id ?? null,
      })
      if (!index.styleProfileChosen) {
        await get().ensureUnifiedStyle()
      }
      const focusId = stillThere ? currentId : index.artifacts[0]?.id
      if (focusId) await get().selectArtifact(focusId)
      else set({ currentHtml: null, currentNotes: null })
    } catch (error) {
      set({ error: error instanceof Error ? error.message : String(error) })
    }
  },

  ensureSkill: async () => {
    const { useDiagramGraphSampleStore } = await import(
      '../components/DiagramGraph/sample/diagramGraphSampleStore'
    )
    if (useDiagramGraphSampleStore.getState().enabled) return
    const { client, project } = useWorkbenchStore.getState()
    if (!client || !project) return
    set({ ensuring: true, error: null })
    try {
      const result = await client.ensureDiagramDesignSkill(project.projectId)
      set({ skillStatus: result.status, ensuring: false })
      await get().ensureUnifiedStyle()
    } catch (error) {
      set({
        ensuring: false,
        error: error instanceof Error ? error.message : String(error),
      })
    }
  },

  ensureUnifiedStyle: async () => {
    const { client, project } = useWorkbenchStore.getState()
    if (!client || !project) return
    try {
      const index = await client.chooseDiagramStyle(project.projectId, {
        kind: 'project-os-tech',
      })
      set({
        styleChosen: index.styleProfileChosen,
        artifacts: index.artifacts,
      })
    } catch (error) {
      set({
        error: error instanceof Error ? error.message : String(error),
      })
    }
  },

  cancelGenerate: () => {
    if (!get().busy) return
    set((state) => ({
      busy: false,
      generateEpoch: state.generateEpoch + 1,
    }))
  },

  generate: async (source = 'overlay') => {
    const { useDiagramGraphSampleStore } = await import(
      '../components/DiagramGraph/sample/diagramGraphSampleStore'
    )
    if (useDiagramGraphSampleStore.getState().enabled) {
      useWorkbenchStore.getState().pushToast({
        type: 'info',
        message: 'Sample mode only — this action does not call the backend.',
      })
      return null
    }
    const { client, project } = useWorkbenchStore.getState()
    const draft = get().composerDraft.trim()
    if (!client || !project || !draft) return null

    const epoch = get().generateEpoch

    if (shouldGenerateWireframe(get().typeHint, draft)) {
      set({
        busy: true,
        error: null,
        composerSheet: 'activity',
        surfaceMode: 'wireframe',
        typeHint: 'ui-wireframe',
      })
      try {
        const { useWireframePackStore } = await import('./wireframePackStore')
        const wireframeStore = useWireframePackStore.getState()
        wireframeStore.setComposerDraft(draft)
        const pack = await wireframeStore.generate(source)
        if (get().generateEpoch !== epoch) return null
        if (!pack) {
          set({
            busy: false,
            error: wireframeStore.error ?? 'Wireframe pack generation failed',
            composerSheet: 'activity',
          })
          return null
        }
        set({
          composerDraft: '',
          busy: false,
          composerSheet: 'details',
          surfaceMode: 'wireframe',
          pendingSummary: {
            artifactId: pack.id,
            packId: pack.id,
            title: pack.title,
            visualType: 'ui-wireframe',
            prompt: pack.prompt,
            source,
          },
        })
        useChatSessionStore.getState().setDiagramGraphOpen(true)
        return null
      } catch (error) {
        if (get().generateEpoch !== epoch) return null
        set({
          busy: false,
          error: error instanceof Error ? error.message : String(error),
          composerSheet: 'activity',
        })
        return null
      }
    }

    set({ busy: true, error: null, composerSheet: 'activity', surfaceMode: 'diagram' })
    try {
      await get().ensureSkill()
      if (get().generateEpoch !== epoch) return null
      const sessionId = useChatSessionStore.getState().activeSessionId
      const recentMessages = useWorkbenchStore
        .getState()
        .messages.filter((m) => (m.role === 'user' || m.role === 'assistant') && m.content.trim())
        .slice(-6)
        .map((m) => `${m.role === 'user' ? 'User' : 'Assistant'}: ${m.content.trim().slice(0, 400)}`)
      const recentConversation =
        recentMessages.length > 0
          ? `Recent chat context:\n${recentMessages.join('\n')}`.slice(0, 2_400)
          : ''
      const baseDiagramId =
        source === 'overlay' && get().refineMode && get().currentArtifactId
          ? get().currentArtifactId
          : null
      const artifact = await client.generateDiagram(project.projectId, {
        prompt: draft,
        diagramTypeHint: get().typeHint === 'ui-wireframe' ? 'auto' : get().typeHint,
        sourceSessionId: sessionId,
        ...(baseDiagramId ? { baseDiagramId } : {}),
        contextNotes: [
          `Project: ${project.displayName || project.projectId}`,
          `Root: ${project.workspaceRoot}`,
          recentConversation,
        ]
          .filter(Boolean)
          .join('\n\n'),
      })
      if (get().generateEpoch !== epoch) return null
      set({ composerDraft: '', busy: false, composerSheet: 'details', styleChosen: true })
      get().presentArtifact(artifact, source)
      return artifact
    } catch (error) {
      if (get().generateEpoch !== epoch) return null
      set({
        busy: false,
        error: error instanceof Error ? error.message : String(error),
        composerSheet: 'activity',
      })
      return null
    }
  },

  requestRegenerate: () => {
    const current = get().artifacts.find((item) => item.id === get().currentArtifactId)
    if (!current) return
    const source = get().pendingSummary?.source ?? 'overlay'
    if (notesDocumentHasContent(get().currentNotes)) {
      set({
        regenerateConfirm: {
          previousId: current.id,
          prompt: current.prompt,
          source,
        },
      })
      return
    }
    void get().regenerate({ keepNotes: false })
  },

  cancelRegenerateConfirm: () => set({ regenerateConfirm: null }),

  confirmRegenerate: async (keepNotes) => {
    const confirm = get().regenerateConfirm
    if (!confirm) return
    set({ regenerateConfirm: null })
    await get().regenerate({ keepNotes })
  },

  regenerate: async (opts) => {
    const keepNotes = opts?.keepNotes ?? false
    const previousId = get().currentArtifactId
    const previousNotes = get().currentNotes
    const current = get().artifacts.find((item) => item.id === previousId)
    if (!current) return
    const source = get().pendingSummary?.source ?? 'overlay'
    set({ composerDraft: current.prompt })
    const artifact = await get().generate(source)
    if (!artifact || !keepNotes || !previousId || previousId === artifact.id) return
    if (!notesDocumentHasContent(previousNotes)) return
    const { client, project } = useWorkbenchStore.getState()
    if (!client || !project) return
    try {
      const notes = await client.updateDiagramNotes(project.projectId, artifact.id, {
        blocks: previousNotes!.blocks.map((block) => ({
          ...block,
          updatedAt: new Date().toISOString(),
        })),
      })
      set({
        currentNotes: notes,
        artifacts: get().artifacts.map((item) =>
          item.id === artifact.id
            ? {
                ...item,
                hasNotes: notesDocumentHasContent(notes),
                notesUpdatedAt: notes.updatedAt,
              }
            : item,
        ),
      })
    } catch (error) {
      set({ error: error instanceof Error ? error.message : String(error) })
    }
  },

  saveNotes: async (blocks, forDiagramId) => {
    const diagramId = forDiagramId ?? get().currentArtifactId
    if (!diagramId) return
    const { useDiagramGraphSampleStore } = await import(
      '../components/DiagramGraph/sample/diagramGraphSampleStore'
    )
    if (useDiagramGraphSampleStore.getState().enabled) {
      const notes = {
        version: 1 as const,
        diagramId,
        blocks,
        updatedAt: new Date().toISOString(),
      }
      const stillCurrent = get().currentArtifactId === diagramId
      const cachedHtml =
        get().previewCache[diagramId]?.html ?? (stillCurrent ? get().currentHtml : null)
      set({
        ...(stillCurrent ? { currentNotes: notes } : {}),
        ...(cachedHtml
          ? {
              previewCache: rememberPreview(get().previewCache, diagramId, cachedHtml, notes),
            }
          : {}),
        artifacts: get().artifacts.map((item) =>
          item.id === diagramId
            ? {
                ...item,
                hasNotes: notesDocumentHasContent(notes),
                notesUpdatedAt: notes.updatedAt,
              }
            : item,
        ),
      })
      return
    }
    const { client, project } = useWorkbenchStore.getState()
    if (!client || !project) return
    set({ notesSaving: true })
    try {
      const notes = await client.updateDiagramNotes(project.projectId, diagramId, { blocks })
      const stillCurrent = get().currentArtifactId === diagramId
      const cachedHtml =
        get().previewCache[diagramId]?.html ?? (stillCurrent ? get().currentHtml : null)
      set({
        ...(stillCurrent ? { currentNotes: notes } : {}),
        notesSaving: false,
        ...(cachedHtml
          ? {
              previewCache: rememberPreview(get().previewCache, diagramId, cachedHtml, notes),
            }
          : {}),
        artifacts: get().artifacts.map((item) =>
          item.id === diagramId
            ? {
                ...item,
                hasNotes: notesDocumentHasContent(notes),
                notesUpdatedAt: notes.updatedAt,
              }
            : item,
        ),
      })
    } catch (error) {
      set({
        notesSaving: false,
        error: error instanceof Error ? error.message : String(error),
      })
    }
  },

  clear: () => {
    set({
      artifacts: [],
      currentArtifactId: null,
      currentHtml: null,
      currentNotes: null,
      previewCache: {},
      composerDraft: '',
      typeHint: 'auto',
      refineMode: false,
      surfaceMode: 'diagram',
      composerSheet: 'none',
      busy: false,
      generateEpoch: 0,
      ensuring: false,
      notesSaving: false,
      error: null,
      skillStatus: null,
      sampleMode: false,
      styleChosen: false,
      pendingSummary: null,
      regenerateConfirm: null,
      returnTo: null,
    })
  },
}))
