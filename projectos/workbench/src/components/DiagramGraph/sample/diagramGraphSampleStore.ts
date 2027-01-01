/**
 * DEV-ONLY Diagram Graph sample store.
 * Delete with `sample/` before shipping.
 */
import { create } from 'zustand'
import {
  emptyDiagramNotes,
  type DiagramNotesDocument,
  type DiagramVisualTypeHint,
} from '@contracts/index'
import { useChatSessionStore } from '../../../state/chatSessionStore'
import { useWorkbenchStore } from '../../../state/workbenchStore'
import {
  clearSampleSessions,
  registerSampleSessions,
} from '../../../state/sampleSessionRegistry'
import {
  useDiagramGraphStore,
  type DiagramPreviewEntry,
} from '../../../state/diagramGraphStore'
import { useWireframePackStore } from '../../../state/wireframePackStore'
import {
  buildDiagramGraphSampleSnapshot,
  DIAGRAM_SAMPLE_WIREFRAME_PACK_ID,
  sampleArtifactMetas,
  type DiagramGraphSampleScenario,
  type DiagramGraphSampleSnapshot,
} from './diagramGraphSampleData'
import {
  buildDiagramSampleSessions,
  diagramSampleSessionId,
  isDiagramSampleSessionId,
  type DiagramSampleSessionKind,
} from './diagramSampleLinks'

interface EnableOptions {
  /** Default true. `false` loads the diagrams only (used when a jump needs them from elsewhere). */
  linkSessions?: boolean
  /**
   * Default true. When false, register/populate sample data without opening the
   * diagram overlay or switching the active chat session (sample-ui-workbench hydrate).
   */
  openOverlay?: boolean
}

interface DiagramGraphSampleState {
  enabled: boolean
  scenario: DiagramGraphSampleScenario
  snapshot: DiagramGraphSampleSnapshot
  seedEpoch: number

  /** Sample sessions are registered (in memory) and linked to the sample diagrams. */
  sessionsLinked: boolean
  /** The real session that was active before the sample took over the chat. */
  previousSessionId: string | null
  enable: (scenario?: DiagramGraphSampleScenario, options?: EnableOptions) => void
  disable: () => void
  /** Switch the chat sidebar to one of the linked sample sessions. */
  activateSession: (kind: DiagramSampleSessionKind) => Promise<void>
  /** Show the linked session's Agent Flow window (its timeline links back to the diagrams). */
  openAgentFlow: () => Promise<void>
  setScenario: (scenario: DiagramGraphSampleScenario) => void
  openSample: (scenario?: DiagramGraphSampleScenario) => void
  /** Re-apply snapshot into diagram / wireframe stores (overlay remount). */
  applyToWorkbench: () => void
}

function rebuild(scenario: DiagramGraphSampleScenario): Pick<
  DiagramGraphSampleState,
  'scenario' | 'snapshot'
> {
  return {
    scenario,
    snapshot: buildDiagramGraphSampleSnapshot(scenario, useWorkbenchStore.getState().locale),
  }
}

function previewCacheFromSnapshot(
  snapshot: DiagramGraphSampleSnapshot,
): Record<string, DiagramPreviewEntry> {
  const cache: Record<string, DiagramPreviewEntry> = {}
  for (const artifact of snapshot.artifacts) {
    const notes: DiagramNotesDocument =
      artifact.notes ?? emptyDiagramNotes(artifact.id)
    cache[artifact.id] = { html: artifact.html, notes }
  }
  return cache
}

function typeHintForScenario(
  scenario: DiagramGraphSampleScenario,
): DiagramVisualTypeHint {
  if (scenario === 'gallery') return 'auto'
  if (scenario === 'ui-wireframe') return 'ui-wireframe'
  return scenario
}

function applySnapshot(
  snapshot: DiagramGraphSampleSnapshot,
  sessionsLinked: boolean,
  options: { preserveSelection?: boolean } = {},
) {
  if (snapshot.scenario === 'ui-wireframe' && snapshot.wireframePack) {
    useWireframePackStore.getState().presentPack(snapshot.wireframePack, 'overlay')
    // presentPack also schedules enterWireframeMode async — set surface sync for sample UX.
    useDiagramGraphStore.setState({
      skillStatus: snapshot.skillStatus,
      styleChosen: true,
      busy: false,
      ensuring: false,
      error: null,
      artifacts: [],
      currentArtifactId: null,
      currentHtml: null,
      currentNotes: null,
      previewCache: {},
      surfaceMode: 'wireframe',
      typeHint: 'ui-wireframe',
    })
    return
  }

  // Re-applying on overlay remount must not undo a jump: a chat card / Agent Flow row may have
  // just selected another diagram before the overlay opened.
  const diagramState = useDiagramGraphStore.getState()
  const keepId = options.preserveSelection ? diagramState.currentArtifactId : null
  const preserveWireframeSurface =
    Boolean(options.preserveSelection) && diagramState.surfaceMode === 'wireframe'
  const focus =
    snapshot.artifacts.find((item) => item.id === keepId) ??
    snapshot.artifacts.find((item) => item.id === snapshot.focusArtifactId) ??
    snapshot.artifacts[0]
  const notes = focus?.notes ?? (focus ? emptyDiagramNotes(focus.id) : null)

  useDiagramGraphStore.setState({
    artifacts: sampleArtifactMetas(snapshot.artifacts),
    currentArtifactId: focus?.id ?? null,
    currentHtml: focus?.html ?? null,
    currentNotes: notes,
    previewCache: previewCacheFromSnapshot(snapshot),
    skillStatus: snapshot.skillStatus,
    sampleMode: true,
    styleChosen: true,
    // Remounting Diagram Graph while the user is already on 「线稿」must keep wireframe mode.
    surfaceMode: preserveWireframeSurface ? 'wireframe' : 'diagram',
    typeHint: preserveWireframeSurface
      ? 'ui-wireframe'
      : typeHintForScenario(snapshot.scenario),
    busy: false,
    ensuring: false,
    error: null,
    composerSheet: focus ? 'details' : 'none',
    composerDraft: focus?.prompt ?? '',
    // With linked sessions the diagrams hang off chat messages; the singleton summary card
    // would show the same diagram twice.
    pendingSummary: focus && !sessionsLinked
      ? {
          artifactId: focus.id,
          title: focus.title,
          visualType: focus.visualType,
          prompt: focus.prompt,
          source: 'overlay',
        }
      : null,
    regenerateConfirm: null,
  })

  // Gallery remounts (sample-ui-workbench hydrate / overlay reopen) must not wipe disk-loaded
  // wireframe packs. Only clear a pure in-memory sample pack when leaving that injection with
  // no workspace packs available; explicit disable() still clears everything.
  const wireframe = useWireframePackStore.getState()
  const sampleInjected =
    wireframe.currentPack?.id === DIAGRAM_SAMPLE_WIREFRAME_PACK_ID
  if (sampleInjected && wireframe.packs.length === 0) {
    useWireframePackStore.setState({
      currentPack: null,
      currentScreenId: null,
      pendingSummary: null,
      error: null,
      busy: false,
    })
  }

}

/** Register the in-memory sample sessions and list them in the chat history. */
function registerLinkedSessions(): void {
  registerSampleSessions(buildDiagramSampleSessions(useWorkbenchStore.getState().locale))
  // Any heads update re-lists them (see chatSessionStore); this one makes it immediate.
  useChatSessionStore.setState((state) => ({ heads: [...state.heads] }))
}

async function showChat(): Promise<void> {
  useWorkbenchStore.setState({ rightPanelOpen: true, rightPanelTab: 'chat' })
}

export const useDiagramGraphSampleStore = create<DiagramGraphSampleState>(
  (set, get) => {
    const start = (scenario: DiagramGraphSampleScenario, options: EnableOptions = {}) => {
      const link = options.linkSessions !== false
      const openOverlay = options.openOverlay !== false
      const next = rebuild(scenario)
      set({
        enabled: true,
        seedEpoch: get().seedEpoch + 1,
        ...next,
      })
      applySnapshot(next.snapshot, link)
      if (openOverlay) {
        useChatSessionStore.getState().setDiagramGraphOpen(true)
      }
      if (!link || get().sessionsLinked) return
      const chat = useChatSessionStore.getState()
      set({
        sessionsLinked: true,
        previousSessionId: isDiagramSampleSessionId(chat.activeSessionId)
          ? get().previousSessionId
          : chat.activeSessionId,
      })
      registerLinkedSessions()
      if (openOverlay) {
        void get().activateSession('ask')
      }
    }

    return {
      enabled: false,
      seedEpoch: 0,
      sessionsLinked: false,
      previousSessionId: null,
      ...rebuild('gallery'),

      enable: (scenario = get().scenario, options) => start(scenario, options),

      disable: () => {
        const wasLinked = get().sessionsLinked
        const previousSessionId = get().previousSessionId
        set({ enabled: false, sessionsLinked: false, previousSessionId: null })
        useDiagramGraphStore.getState().clear()
        useWireframePackStore.setState({
          currentPack: null,
          currentScreenId: null,
          pendingSummary: null,
          error: null,
          busy: false,
        })
        if (!wasLinked) return
        void (async () => {
          // Leave a sample session before dropping it from the registry (persist guard needs it).
          const chat = useChatSessionStore.getState()
          if (isDiagramSampleSessionId(chat.activeSessionId)) {
            try {
              if (previousSessionId) await chat.switchSession(previousSessionId)
              // The real session may have been an empty shell that switching away garbage-collected.
              if (isDiagramSampleSessionId(useChatSessionStore.getState().activeSessionId)) {
                await useChatSessionStore.getState().createSession()
              }
            } catch (error) {
              console.error('[diagram-sample] could not restore the previous session', error)
            }
          }
          clearSampleSessions()
          useChatSessionStore.setState((state) => ({
            heads: state.heads.filter((head) => !isDiagramSampleSessionId(head.id)),
          }))
        })()
      },

      activateSession: async (kind) => {
        if (!get().sessionsLinked) return
        await useChatSessionStore.getState().switchSession(diagramSampleSessionId(kind))
        await showChat()
      },

      openAgentFlow: async () => {
        const active = useChatSessionStore.getState().activeSessionId
        if (!isDiagramSampleSessionId(active)) await get().activateSession('ask')
        useChatSessionStore.getState().presentAgentFlow()
      },

      setScenario: (scenario) => {
        const next = rebuild(scenario)
        if (!get().enabled) {
          set(next)
          return
        }
        set({
          seedEpoch: get().seedEpoch + 1,
          ...next,
        })
        applySnapshot(next.snapshot, get().sessionsLinked)
      },

      openSample: (scenario = get().scenario) => start(scenario),

      applyToWorkbench: () => {
        if (!get().enabled) return
        applySnapshot(get().snapshot, get().sessionsLinked, { preserveSelection: true })
      },
    }
  },
)
