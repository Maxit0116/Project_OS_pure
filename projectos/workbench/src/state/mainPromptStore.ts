import { create } from 'zustand'
import type {
  MainPromptReturnPoint,
  PromptContextSnapshot,
  PromptPresentation,
  PromptTargetId,
  SurfaceRouteDecision,
} from '@contracts/main-prompt'
import {
  clearMainPromptDraft,
  loadMainPromptDraft,
  saveMainPromptDraft,
} from '../components/MainPrompt/mainPromptDrafts'
import {
  capturePromptSnapshot,
  getLastMainPromptSurface,
  presentationForSnapshot,
  primaryRefId,
  resolveActivePromptSurface,
} from './mainPromptSurfaceRegistry'
import {
  hasBlockingModal,
  isHiddenPromptSurfaceElement,
} from '../components/MainPrompt/mainPromptContext'
import { dispatchCommandPalette } from '../appMenu/commandPaletteController'
import { useChatSessionStore } from './chatSessionStore'
import { useVoiceAssistantStore } from './voiceAssistantStore'

export type MainPromptSubmitStatus = 'idle' | 'submitting' | 'failed'
export type MainPromptRoutePhase =
  | 'composing'
  | 'routing'
  | 'awaiting_choice'
  | 'awaiting_confirm'
  | 'opening_target'
  | 'waiting_ready'
  | 'submitting'

interface MainPromptState {
  open: boolean
  text: string
  snapshot: PromptContextSnapshot | null
  presentation: PromptPresentation | null
  submitStatus: MainPromptSubmitStatus
  error: string | null
  restoreFocus: HTMLElement | null
  lockedTarget: PromptTargetId | null
  previewDecision: SurfaceRouteDecision | null
  confirmedDecision: SurfaceRouteDecision | null
  routePhase: MainPromptRoutePhase
  requestId: string | null
  inputVersion: number
  returnPoint: MainPromptReturnPoint | null
  fillNotice: PromptTargetId | null
  invoke: (labels?: { placeholder: (surface: PromptContextSnapshot['surfaceId'], title: string) => string }) => boolean
  close: (options?: { saveDraft?: boolean }) => void
  setText: (text: string) => void
  setSubmitStatus: (status: MainPromptSubmitStatus, error?: string | null) => void
  setLockedTarget: (target: PromptTargetId | null) => void
  setPreviewDecision: (decision: SurfaceRouteDecision | null) => void
  setConfirmedDecision: (decision: SurfaceRouteDecision | null) => void
  setRoutePhase: (phase: MainPromptRoutePhase) => void
  setReturnPoint: (point: MainPromptReturnPoint | null) => void
  setFillNotice: (target: PromptTargetId | null) => void
  beginRoute: (requestId: string) => void
  cancelRoute: () => void
  finishRoute: () => void
}

const CENTER_SURFACES = new Set([
  'function-map',
  'code',
  'spatial-captures',
  'organization',
  'loops',
  'sessions',
])

function lastSurfaceStillVisible(): boolean {
  const id = getLastMainPromptSurface()
  if (!id || typeof document === 'undefined') return false
  const overlay = useChatSessionStore.getState().canvasOverlay
  if (overlay !== 'none' && CENTER_SURFACES.has(id)) return false
  const nodes = document.querySelectorAll(`[data-prompt-surface="${CSS.escape(id)}"]`)
  for (const node of nodes) {
    if (!isHiddenPromptSurfaceElement(node)) return true
  }
  return false
}

function defaultPlaceholder(
  surface: PromptContextSnapshot['surfaceId'],
  title: string,
): string {
  return `${surface}: ${title}`
}

const ROUTE_RESET = {
  lockedTarget: null as PromptTargetId | null,
  previewDecision: null as SurfaceRouteDecision | null,
  confirmedDecision: null as SurfaceRouteDecision | null,
  routePhase: 'composing' as MainPromptRoutePhase,
  requestId: null as string | null,
}

export const useMainPromptStore = create<MainPromptState>((set, get) => ({
  open: false,
  text: '',
  snapshot: null,
  presentation: null,
  submitStatus: 'idle',
  error: null,
  restoreFocus: null,
  ...ROUTE_RESET,
  inputVersion: 0,
  returnPoint: null,
  fillNotice: null,

  invoke: (labels) => {
    if (hasBlockingModal()) return false
    // Voice Assistant and Main Prompt share one stacked composer — opening
    // the shell while a VA session is live is intentional (PR B unification).
    dispatchCommandPalette('close')

    if (get().open) {
      return true
    }

    const surfaceId = resolveActivePromptSurface(lastSurfaceStillVisible(), false)
    if (!surfaceId) return false
    const snapshot = capturePromptSnapshot(surfaceId)
    const presentation = presentationForSnapshot(snapshot, {
      placeholder: labels?.placeholder ?? defaultPlaceholder,
    })
    const draft = loadMainPromptDraft({
      projectId: snapshot.projectId,
      surfaceId: snapshot.surfaceId,
      primaryRefId: primaryRefId(snapshot),
    })
    const active = document.activeElement
    set({
      open: true,
      text: draft,
      snapshot,
      presentation,
      submitStatus: 'idle',
      error: null,
      restoreFocus: active instanceof HTMLElement ? active : null,
      ...ROUTE_RESET,
      fillNotice: null,
    })
    return true
  },

  close: (options) => {
    const { snapshot, text, restoreFocus } = get()
    if (snapshot && options?.saveDraft !== false) {
      saveMainPromptDraft(
        {
          projectId: snapshot.projectId,
          surfaceId: snapshot.surfaceId,
          primaryRefId: primaryRefId(snapshot),
        },
        text,
      )
    }
    // Fold Voice Assistant conversation into the same dismiss — no orphan overlay.
    const voice = useVoiceAssistantStore.getState()
    if (voice.overlayOpen) {
      voice.closeOverlay()
    }
    set({
      open: false,
      submitStatus: 'idle',
      error: null,
      ...ROUTE_RESET,
    })
    restoreFocus?.focus?.()
  },

  setText: (text) =>
    set((state) => ({
      text,
      inputVersion: state.inputVersion + 1,
      previewDecision: null,
      confirmedDecision: null,
      routePhase: 'composing',
      error: null,
    })),

  setSubmitStatus: (submitStatus, error = null) => set({ submitStatus, error }),
  setLockedTarget: (lockedTarget) => set({ lockedTarget }),
  setPreviewDecision: (previewDecision) => set({ previewDecision }),
  setConfirmedDecision: (confirmedDecision) => set({ confirmedDecision }),
  setRoutePhase: (routePhase) => set({ routePhase }),
  setReturnPoint: (returnPoint) => set({ returnPoint }),
  setFillNotice: (fillNotice) => set({ fillNotice }),

  beginRoute: (requestId) =>
    set({
      requestId,
      routePhase: 'routing',
      submitStatus: 'submitting',
      error: null,
    }),

  cancelRoute: () =>
    set({
      ...ROUTE_RESET,
      submitStatus: 'idle',
      error: null,
    }),

  finishRoute: () =>
    set({
      ...ROUTE_RESET,
      submitStatus: 'idle',
    }),
}))

export function clearSubmittedMainPromptDraft(): void {
  const snapshot = useMainPromptStore.getState().snapshot
  if (!snapshot) return
  clearMainPromptDraft({
    projectId: snapshot.projectId,
    surfaceId: snapshot.surfaceId,
    primaryRefId: primaryRefId(snapshot),
  })
}
