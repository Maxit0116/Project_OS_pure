import { create } from 'zustand'
import { budgetSemanticNodes, prefersReducedMotion } from '../camera/semanticNodeBudget'
import { DEFAULT_ORG_V2_FIXTURE } from './fixtures'
import type {
  BlueprintId,
  CloneId,
  OrganizationSnapshot,
  OrgViewMode,
  PodId,
  ZoomLevel,
} from './types'

export type FocusDrawerMode = 'blueprint_archive' | 'clean_clone' | null

interface OrganizationV2Store {
  snapshot: OrganizationSnapshot
  viewMode: OrgViewMode
  zoom: ZoomLevel
  selectedPodId: PodId | null
  expandedPodId: PodId | null
  selectedBlueprintId: BlueprintId | null
  selectedCloneId: CloneId | null
  /** Wave 2 hooks — selection opens placeholder drawer shell. */
  focusDrawerMode: FocusDrawerMode
  /** Main Prompt fill target for organization_v2 delivery. */
  composerDraft: string
  reduceMotion: boolean

  setViewMode: (mode: OrgViewMode) => void
  selectPod: (podId: PodId | null) => void
  expandPod: (podId: PodId) => void
  collapseToL1: () => void
  selectBlueprint: (blueprintId: BlueprintId) => void
  selectClone: (cloneId: CloneId) => void
  closeFocusDrawer: () => void
  setComposerDraft: (value: string) => void
  syncReducedMotion: () => void
  resetToFixtures: () => void
}

function initialState() {
  const snapshot = DEFAULT_ORG_V2_FIXTURE
  return {
    snapshot,
    viewMode: snapshot.defaultView as OrgViewMode,
    zoom: 'L1' as ZoomLevel,
    selectedPodId: null as PodId | null,
    expandedPodId: null as PodId | null,
    selectedBlueprintId: null as BlueprintId | null,
    selectedCloneId: null as CloneId | null,
    focusDrawerMode: null as FocusDrawerMode,
    composerDraft: '',
    reduceMotion: prefersReducedMotion(),
  }
}

export const useOrganizationV2Store = create<OrganizationV2Store>((set, get) => ({
  ...initialState(),

  setViewMode: (mode) => set({ viewMode: mode }),

  selectPod: (podId) => set({ selectedPodId: podId }),

  expandPod: (podId) =>
    set({
      selectedPodId: podId,
      expandedPodId: podId,
      zoom: 'L2',
      selectedBlueprintId: null,
      selectedCloneId: null,
      focusDrawerMode: null,
    }),

  collapseToL1: () =>
    set({
      zoom: 'L1',
      expandedPodId: null,
      selectedBlueprintId: null,
      selectedCloneId: null,
      focusDrawerMode: null,
    }),

  selectBlueprint: (blueprintId) =>
    set({
      selectedBlueprintId: blueprintId,
      selectedCloneId: null,
      focusDrawerMode: 'blueprint_archive',
    }),

  selectClone: (cloneId) =>
    set({
      selectedCloneId: cloneId,
      selectedBlueprintId: get().snapshot.clones.find((c) => c.id === cloneId)?.blueprintId ?? null,
      focusDrawerMode: 'clean_clone',
    }),

  closeFocusDrawer: () =>
    set({
      focusDrawerMode: null,
    }),

  setComposerDraft: (value) => set({ composerDraft: value }),

  syncReducedMotion: () => set({ reduceMotion: prefersReducedMotion() }),

  resetToFixtures: () => set(initialState()),
}))

export function selectVisibleSemanticBudget(state: OrganizationV2Store) {
  return budgetSemanticNodes({
    zoom: state.zoom,
    pods: state.snapshot.pods,
    blueprints: state.snapshot.blueprints,
    clones: state.snapshot.clones,
    expandedPodId: state.expandedPodId,
  })
}
