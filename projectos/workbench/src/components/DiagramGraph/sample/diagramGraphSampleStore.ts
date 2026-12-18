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
import {
  useDiagramGraphStore,
  type DiagramPreviewEntry,
} from '../../../state/diagramGraphStore'
import { useWireframePackStore } from '../../../state/wireframePackStore'
import {
  buildDiagramGraphSampleSnapshot,
  sampleArtifactMetas,
  type DiagramGraphSampleScenario,
  type DiagramGraphSampleSnapshot,
} from './diagramGraphSampleData'

interface DiagramGraphSampleState {
  enabled: boolean
  scenario: DiagramGraphSampleScenario
  snapshot: DiagramGraphSampleSnapshot
  seedEpoch: number

  enable: (scenario?: DiagramGraphSampleScenario) => void
  disable: () => void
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
    snapshot: buildDiagramGraphSampleSnapshot(scenario),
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

function applySnapshot(snapshot: DiagramGraphSampleSnapshot) {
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

  const focus =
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
    surfaceMode: 'diagram',
    typeHint: typeHintForScenario(snapshot.scenario),
    busy: false,
    ensuring: false,
    error: null,
    composerSheet: focus ? 'details' : 'none',
    composerDraft: focus?.prompt ?? '',
    pendingSummary: focus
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

  useWireframePackStore.setState({
    currentPack: null,
    currentScreenId: null,
    pendingSummary: null,
    error: null,
    busy: false,
  })

  useChatSessionStore.getState().setDiagramGraphOpen(true)
}

export const useDiagramGraphSampleStore = create<DiagramGraphSampleState>(
  (set, get) => ({
    enabled: false,
    seedEpoch: 0,
    ...rebuild('gallery'),

    enable: (scenario = get().scenario) => {
      const next = rebuild(scenario)
      set({
        enabled: true,
        seedEpoch: get().seedEpoch + 1,
        ...next,
      })
      applySnapshot(next.snapshot)
    },

    disable: () => {
      set({ enabled: false })
      useDiagramGraphStore.getState().clear()
      useWireframePackStore.setState({
        currentPack: null,
        currentScreenId: null,
        pendingSummary: null,
        error: null,
        busy: false,
      })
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
      applySnapshot(next.snapshot)
    },

    openSample: (scenario = get().scenario) => {
      const next = rebuild(scenario)
      set({
        enabled: true,
        seedEpoch: get().seedEpoch + 1,
        ...next,
      })
      applySnapshot(next.snapshot)
    },

    applyToWorkbench: () => {
      if (!get().enabled) return
      applySnapshot(get().snapshot)
    },
  }),
)
