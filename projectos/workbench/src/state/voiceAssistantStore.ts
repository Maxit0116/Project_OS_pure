import { create } from 'zustand'
import {
  loadVoiceAssistantPreferences,
  saveVoiceAssistantPreferences,
  type VoiceAssistantPreferences,
} from '../preferences/voiceAssistant'
import {
  acquireHeldMicStream,
  hasLiveHeldMicStream,
  releaseHeldMicStream,
} from '../components/VoiceAssistant/heldMicStream'
import {
  micPermissionFromCaptureError,
  queryMicrophonePermission,
  requestMicrophonePermission,
  type MicPermissionState,
} from '../components/VoiceAssistant/micPermission'
import {
  matchVoiceDevToolAction,
  type VoiceDevToolAction,
} from '../components/VoiceAssistant/voiceAgentActions'
import {
  isDisallowedLocalComputerUseIntent,
  matchVoiceLocalAppAction,
  type VoiceLocalAppAction,
} from '../components/VoiceAssistant/voiceLocalAppActions'
import {
  matchVoiceDesktopComputerUseAction,
  type VoiceDesktopComputerUseAction,
} from '../components/VoiceAssistant/voiceDesktopComputerUse'
import {
  executeVoiceDevToolAction,
  executeVoiceLocalAppAction,
} from '../components/VoiceAssistant/executeVoiceAction'
import type { DesktopComputerUseProgress } from '@contracts/index'
import {
  buildOrganizeCardPrompt,
  formatOrganizeCardForSubmit,
  parseOrganizeCardResponse,
  type OrganizedVoiceCard,
  type OrganizeVoiceCardError,
} from '../components/VoiceAssistant/organizeVoiceCard'
import { useChatSessionStore } from './chatSessionStore'
import { useWorkbenchStore } from './workbenchStore'

export type VoiceListeningStatus =
  | 'off'
  | 'permission_needed'
  | 'listening'
  | 'muted'
  | 'conversation'
  /** On-device speech model is loading before the spotter can hear. */
  | 'preparing'
  /** Spotter cannot run (no Web Speech in Electron, Whisper failed, etc.). */
  | 'unavailable'

export type VoiceInvokeSource = 'shortcut' | 'wake' | 'settings_test'

export type VoiceDictationPhase =
  | 'idle'
  | 'starting'
  | 'listening'
  | 'unavailable'

export interface VoiceTurn {
  id: string
  role: 'user' | 'assistant' | 'system'
  content: string
  timestamp: string
}

export type PendingVoiceAction =
  | { kind: 'devtool'; action: VoiceDevToolAction; utterance: string }
  | { kind: 'local_app'; action: VoiceLocalAppAction; utterance: string }
  | { kind: 'desktop_cu'; action: VoiceDesktopComputerUseAction; utterance: string }

export type PendingOrganizeState =
  | { status: 'generating'; revision: number }
  | { status: 'ready'; card: OrganizedVoiceCard }
  | { status: 'error'; error: OrganizeVoiceCardError; revision: number }

interface VoiceAssistantStore {
  prefs: VoiceAssistantPreferences
  overlayOpen: boolean
  listeningStatus: VoiceListeningStatus
  micPermission: MicPermissionState
  turns: VoiceTurn[]
  pendingAction: PendingVoiceAction | null
  /** Distinct from computer-use pendingAction — confirm-before organize card. */
  pendingOrganize: PendingOrganizeState | null
  /** Monotonic revision counter so regenerate after speech/typed edits always bumps. */
  organizeRevisionCounter: number
  /** Live / editable composer text (includes rolling dictation transcript). */
  composerDraft: string
  /** Bumps whenever the overlay opens so dictation auto-starts once per open. */
  dictationSessionId: number
  dictationPhase: VoiceDictationPhase
  /** True after speech ended (silence or I’m-done) until draft is submitted or revised. */
  awaitingSendOrOrganize: boolean
  busy: boolean
  /** Bumped by cancelInFlight so late ask replies are ignored after Stop. */
  inFlightEpoch: number
  lastInvokeSource: VoiceInvokeSource | null
  /** True while wake-word spotting session is active (tracks leftover listening). */
  wakeSpotterActive: boolean
  /** Live DeskDive computer-use progress while a CU run is in flight. */
  cuProgress: DesktopComputerUseProgress | null

  hydrate: () => void
  updatePrefs: (patch: Partial<VoiceAssistantPreferences>) => void
  setWakeSpotterActive: (active: boolean) => void
  setListeningStatus: (status: VoiceListeningStatus) => void
  setMicPermission: (state: MicPermissionState) => void
  setComposerDraft: (text: string) => void
  setDictationPhase: (phase: VoiceDictationPhase) => void
  /** Called by dictation when rolling ASR produces text. */
  applyDictationTranscript: (text: string) => void
  /** Silence or explicit I’m-done ended this listen. */
  finishDictationUtterance: (text?: string) => void

  invokeOverlay: (source: VoiceInvokeSource, seedUtterance?: string) => void
  closeOverlay: () => void

  requestMicAccess: () => Promise<MicPermissionState>
  refreshMicPermission: () => Promise<MicPermissionState>
  setMuted: (muted: boolean) => void
  /** Fully stop always-on listening — persists off and clears mute; no leftover listening. */
  stopAlwaysOnListening: () => void
  enableAlwaysOnListening: () => Promise<MicPermissionState>

  submitUtterance: (text: string) => Promise<void>
  /** Send composer when organize-before-confirm is off (no auto-submit after speech). */
  sendComposerDraft: () => Promise<void>
  confirmPendingAction: () => Promise<void>
  cancelPendingAction: () => void
  /** Soft-cancel busy ask / settle UI; also clears a pending confirm card. */
  cancelInFlight: () => void
  confirmOrganizeCard: () => Promise<void>
  cancelOrganizeCard: () => void
  /** Regenerate organize card from current composer draft (revision path). */
  regenerateOrganizeCard: () => Promise<void>
  clearTurns: () => void
}

function nowIso(): string {
  return new Date().toISOString()
}

function makeTurn(role: VoiceTurn['role'], content: string): VoiceTurn {
  return {
    id: `voice_${crypto.randomUUID()}`,
    role,
    content,
    timestamp: nowIso(),
  }
}

async function syncTurnsToChat(turns: VoiceTurn[]): Promise<void> {
  const transcript = turns
    .filter((t) => t.role !== 'system')
    .map((t) => `${t.role === 'user' ? 'User' : 'Pure'}: ${t.content}`)
    .join('\n')
  if (!transcript.trim()) return
  try {
    await useChatSessionStore.getState().createSession({
      seedWelcome: false,
      activate: false,
      chatMode: 'ask',
      title: 'Voice',
      draftInput: transcript,
    })
  } catch {
    /* background sync is best-effort */
  }
}

async function askLocalOrAgent(question: string): Promise<string> {
  const { client, project } = useWorkbenchStore.getState()
  if (client?.askAgent && project?.projectId) {
    try {
      const answer = await client.askAgent({
        projectId: project.projectId,
        scope: { kind: 'global' },
        question,
        language: { mode: 'auto' },
      })
      if (answer?.answer?.trim()) return answer.answer.trim()
    } catch {
      /* fall through to local reply */
    }
  }
  return (
    'I can help with Project OS DevTool, open other local apps, and run desktop computer use ' +
    'via local DeskDive. Try “open settings”, “open Safari”, or “click the Submit button”. ' +
    'Computer use requires permission in Settings and a confirmation here. I will not send ' +
    'messages, make purchases, or connect accounts.'
  )
}

function computerUseDeniedTurn(): VoiceTurn {
  return makeTurn(
    'assistant',
    'Computer use is off. Enable “Allow computer use” in Settings → Voice, then ask again. I will still confirm before running anything.',
  )
}

async function runOrganizeFromDraft(
  get: () => VoiceAssistantStore,
  set: (
    partial:
      | Partial<VoiceAssistantStore>
      | ((state: VoiceAssistantStore) => Partial<VoiceAssistantStore>),
  ) => void,
  revision: number,
): Promise<void> {
  const draft = get().composerDraft.trim()
  if (!draft) {
    set({
      pendingOrganize: { status: 'error', error: 'empty', revision },
      awaitingSendOrOrganize: true,
    })
    return
  }

  set({
    pendingOrganize: { status: 'generating', revision },
    awaitingSendOrOrganize: true,
  })

  const { client, project } = useWorkbenchStore.getState()
  if (!client?.askAgent || !project?.projectId) {
    set({
      pendingOrganize: { status: 'error', error: 'no_model', revision },
    })
    return
  }

  try {
    const answer = await client.askAgent({
      projectId: project.projectId,
      scope: { kind: 'global' },
      question: buildOrganizeCardPrompt(draft),
      language: { mode: 'auto' },
    })
    // Ignore stale generations if the user revised again.
    const latest = get().pendingOrganize
    if (!latest || latest.status !== 'generating' || latest.revision !== revision) return

    const card = parseOrganizeCardResponse(answer?.answer ?? '', draft, revision)
    if (!card) {
      set({ pendingOrganize: { status: 'error', error: 'failed', revision } })
      return
    }
    set({ pendingOrganize: { status: 'ready', card } })
  } catch {
    const latest = get().pendingOrganize
    if (!latest || latest.status !== 'generating' || latest.revision !== revision) return
    set({ pendingOrganize: { status: 'error', error: 'failed', revision } })
  }
}

export const useVoiceAssistantStore = create<VoiceAssistantStore>((set, get) => ({
  prefs: loadVoiceAssistantPreferences(),
  overlayOpen: false,
  listeningStatus: 'off',
  micPermission: 'unknown',
  turns: [],
  pendingAction: null,
  pendingOrganize: null,
  organizeRevisionCounter: 0,
  composerDraft: '',
  dictationSessionId: 0,
  dictationPhase: 'idle',
  awaitingSendOrOrganize: false,
  busy: false,
  inFlightEpoch: 0,
  lastInvokeSource: null,
  wakeSpotterActive: false,
  cuProgress: null,

  hydrate: () => {
    set({ prefs: loadVoiceAssistantPreferences() })
  },

  updatePrefs: (patch) => {
    const prefs = { ...get().prefs, ...patch }
    saveVoiceAssistantPreferences(prefs)
    set({ prefs })
    if (!prefs.alwaysOnListening) {
      set((state) => ({
        listeningStatus:
          state.overlayOpen && state.listeningStatus === 'conversation'
            ? 'conversation'
            : 'off',
        wakeSpotterActive: false,
      }))
    }
  },

  setWakeSpotterActive: (active) => set({ wakeSpotterActive: active }),

  setListeningStatus: (status) => set({ listeningStatus: status }),

  setMicPermission: (state) => set({ micPermission: state }),

  setComposerDraft: (text) => {
    const pending = get().pendingOrganize
    // Typed edits while a card is showing mark a revision path — clear ready card
    // so Confirm cannot execute a stale organization. Regeneration is explicit.
    if (pending?.status === 'ready' && text !== pending.card.sourceUtterance) {
      set({
        composerDraft: text,
        pendingOrganize: null,
        awaitingSendOrOrganize: false,
      })
      void import('../components/MainPrompt/unifyVoiceMainPrompt').then((mod) => {
        mod.syncVoiceDraftIntoComposer(text)
      })
      return
    }
    set({ composerDraft: text })
    void import('../components/MainPrompt/unifyVoiceMainPrompt').then((mod) => {
      mod.syncVoiceDraftIntoComposer(text)
    })
  },

  setDictationPhase: (phase) => set({ dictationPhase: phase }),

  applyDictationTranscript: (text) => {
    set({
      composerDraft: text,
      awaitingSendOrOrganize: false,
    })
    // Further speech while a card is showing is a revision — drop the old card.
    if (get().pendingOrganize) {
      set({ pendingOrganize: null })
    }
    // Keep the unified Main Prompt textarea in sync (lazy import avoids cycles).
    void import('../components/MainPrompt/unifyVoiceMainPrompt').then((mod) => {
      mod.syncVoiceDraftIntoComposer(text)
    })
  },

  finishDictationUtterance: (text) => {
    const draft = (text ?? get().composerDraft).trim()
    if (text != null) {
      set({ composerDraft: text })
    }
    set({
      dictationPhase: 'idle',
      awaitingSendOrOrganize: Boolean(draft),
    })

    if (!draft) return

    if (get().prefs.organizeBeforeConfirm) {
      void get().regenerateOrganizeCard()
    }
  },

  invokeOverlay: (source, seedUtterance) => {
    const seed = seedUtterance?.trim() ?? ''
    set((state) => ({
      overlayOpen: true,
      lastInvokeSource: source,
      listeningStatus: 'conversation',
      pendingOrganize: null,
      awaitingSendOrOrganize: false,
      dictationPhase: 'starting',
      dictationSessionId: state.dictationSessionId + 1,
      composerDraft: seed || state.composerDraft,
    }))
    // Seeded residual from browser wake matching still goes through submit when
    // organize-before-confirm is off; with organize on, leave it in the draft for
    // the card path after dictation/finish. Prefer auto-dictation over immediate
    // submit so the user can keep speaking — only auto-submit legacy seed when
    // organize is off AND we intentionally want residual handled (browser wake).
    // Product: do not auto-submit after speech; seed residual stays editable.
    // Open the unified stacked composer — VoiceAssistantOverlay no longer hosts UI.
    void import('../components/MainPrompt/unifyVoiceMainPrompt').then((mod) => {
      mod.ensureComposerOpenForVoice(seed || undefined)
    })
  },

  closeOverlay: () => {
    set({
      overlayOpen: false,
      pendingAction: null,
      pendingOrganize: null,
      dictationPhase: 'idle',
      awaitingSendOrOrganize: false,
      listeningStatus: get().prefs.alwaysOnListening
        ? get().prefs.muted
          ? 'muted'
          : 'listening'
        : 'off',
    })
  },

  requestMicAccess: async () => {
    const state = await requestMicrophonePermission()
    set({ micPermission: state })
    return state
  },

  refreshMicPermission: async () => {
    const state = await queryMicrophonePermission()
    // Electron often reports unknown/prompt after a real grant. Keep granted
    // when capture is already live so always-on does not flap permission UI.
    if (
      (state === 'unknown' || state === 'prompt') &&
      (get().micPermission === 'granted' || hasLiveHeldMicStream())
    ) {
      set({ micPermission: 'granted' })
      return 'granted'
    }
    set({ micPermission: state })
    return state
  },

  setMuted: (muted) => {
    get().updatePrefs({ muted })
    if (!get().prefs.alwaysOnListening) {
      set({ listeningStatus: 'off', wakeSpotterActive: false })
      return
    }
    if (muted) {
      releaseHeldMicStream('always-on')
    }
    set({
      listeningStatus: muted ? 'muted' : 'listening',
      wakeSpotterActive: !muted,
    })
  },

  stopAlwaysOnListening: () => {
    const prefs = {
      ...get().prefs,
      alwaysOnListening: false,
      muted: false,
    }
    saveVoiceAssistantPreferences(prefs)
    releaseHeldMicStream('always-on')
    set({
      prefs,
      wakeSpotterActive: false,
      listeningStatus: get().overlayOpen ? 'conversation' : 'off',
    })
  },

  enableAlwaysOnListening: async () => {
    try {
      // Open the real always-on capture once. A throwaway permission probe would
      // flash the macOS menu-bar microphone indicator and then open it again.
      await acquireHeldMicStream('always-on')
    } catch (error) {
      releaseHeldMicStream('always-on')
      const permission = micPermissionFromCaptureError(error)
      set({
        micPermission: permission,
        listeningStatus: 'permission_needed',
        wakeSpotterActive: false,
      })
      get().updatePrefs({ alwaysOnListening: false })
      return permission
    }
    set({ micPermission: 'granted' })
    get().updatePrefs({ alwaysOnListening: true, muted: false })
    set({
      listeningStatus: get().overlayOpen ? 'conversation' : 'listening',
      wakeSpotterActive: !get().overlayOpen,
    })
    return 'granted'
  },

  submitUtterance: async (text) => {
    const trimmed = text.trim()
    if (!trimmed || get().busy) return

    const epoch = get().inFlightEpoch
    const userTurn = makeTurn('user', trimmed)
    set((state) => ({
      turns: [...state.turns, userTurn],
      busy: true,
      pendingAction: null,
      pendingOrganize: null,
      awaitingSendOrOrganize: false,
      composerDraft: '',
    }))

    if (isDisallowedLocalComputerUseIntent(trimmed)) {
      if (get().inFlightEpoch !== epoch) return
      const refuse = makeTurn(
        'assistant',
        'I will not send messages, make purchases, or connect OAuth/SaaS accounts. I can open a local app or control Project OS DevTool after you confirm.',
      )
      set((state) => ({ turns: [...state.turns, refuse], busy: false }))
      return
    }

    const devToolAction = matchVoiceDevToolAction(trimmed)
    if (devToolAction) {
      if (get().inFlightEpoch !== epoch) return
      const { prefs } = get()
      if (!prefs.computerUseAllowed) {
        set((state) => ({ turns: [...state.turns, computerUseDeniedTurn()], busy: false }))
        return
      }
      const prompt = makeTurn(
        'assistant',
        `I can run “${devToolAction.patterns[0] ?? devToolAction.id}” inside Project OS DevTool. Confirm to continue?`,
      )
      set((state) => ({
        turns: [...state.turns, prompt],
        pendingAction: { kind: 'devtool', action: devToolAction, utterance: trimmed },
        busy: false,
      }))
      return
    }

    const localAppAction = matchVoiceLocalAppAction(trimmed)
    if (localAppAction) {
      if (get().inFlightEpoch !== epoch) return
      const { prefs } = get()
      if (!prefs.computerUseAllowed) {
        set((state) => ({ turns: [...state.turns, computerUseDeniedTurn()], busy: false }))
        return
      }
      const prompt = makeTurn(
        'assistant',
        `I can open the local app “${localAppAction.displayName}” on this Mac (desktop app). I only activate/open it — I will not type, click, send messages, or buy anything. Confirm to continue?`,
      )
      set((state) => ({
        turns: [...state.turns, prompt],
        pendingAction: { kind: 'local_app', action: localAppAction, utterance: trimmed },
        busy: false,
      }))
      return
    }

    const desktopCuAction = matchVoiceDesktopComputerUseAction(trimmed)
    if (desktopCuAction) {
      if (get().inFlightEpoch !== epoch) return
      const { prefs } = get()
      if (!prefs.computerUseAllowed) {
        set((state) => ({ turns: [...state.turns, computerUseDeniedTurn()], busy: false }))
        return
      }
      const prompt = makeTurn(
        'assistant',
        'I can run desktop computer use via local DeskDive (observe screen, then click/type). ' +
          'Destructive clicks may still need Confirm on the DeskDive overlay. ' +
          'I will not send messages, make purchases, or sign in. Confirm to continue?',
      )
      set((state) => ({
        turns: [...state.turns, prompt],
        pendingAction: { kind: 'desktop_cu', action: desktopCuAction, utterance: trimmed },
        busy: false,
      }))
      return
    }

    const reply = await askLocalOrAgent(trimmed)
    if (get().inFlightEpoch !== epoch) return
    const assistantTurn = makeTurn('assistant', reply)
    set((state) => ({
      turns: [...state.turns, assistantTurn],
      busy: false,
    }))

    if (get().prefs.syncToChat) {
      void syncTurnsToChat(get().turns)
    }
  },

  sendComposerDraft: async () => {
    const text = get().composerDraft.trim()
    if (!text || get().busy) return
    if (get().prefs.organizeBeforeConfirm) {
      await get().regenerateOrganizeCard()
      return
    }
    await get().submitUtterance(text)
  },

  confirmPendingAction: async () => {
    const pending = get().pendingAction
    if (!pending || get().busy) return
    if (!get().prefs.computerUseAllowed) {
      set({
        pendingAction: null,
        turns: [
          ...get().turns,
          makeTurn('system', 'Computer use permission was revoked. Action cancelled.'),
        ],
      })
      return
    }

    if (pending.kind === 'desktop_cu') {
      await runDesktopComputerUseFromVoice(get, set, pending.action.goal)
      return
    }

    set({ busy: true })
    const result =
      pending.kind === 'devtool'
        ? await executeVoiceDevToolAction(pending.action.id)
        : await executeVoiceLocalAppAction(pending.action)

    const message = result.ok
      ? pending.kind === 'local_app'
        ? result.detail ?? `Opened ${pending.action.displayName}.`
        : `Done: ${pending.action.id.replace(/_/g, ' ')}.`
      : `Could not run that action${result.message ? `: ${result.message}` : '.'}`

    set((state) => ({
      busy: false,
      pendingAction: null,
      turns: [...state.turns, makeTurn('assistant', message)],
    }))

    if (get().prefs.syncToChat) {
      void syncTurnsToChat(get().turns)
    }
  },

  cancelPendingAction: () => {
    if (!get().pendingAction) return
    set((state) => ({
      pendingAction: null,
      turns: [...state.turns, makeTurn('system', 'Cancelled.')],
    }))
  },

  cancelInFlight: () => {
    if (get().busy) {
      const { client, project } = useWorkbenchStore.getState()
      if (client?.cancelAsk && project?.projectId) {
        void client.cancelAsk(project.projectId)
      }
      set((state) => ({
        busy: false,
        inFlightEpoch: state.inFlightEpoch + 1,
        cuProgress: state.cuProgress
          ? { ...state.cuProgress, active: false, phase: 'done', message: 'Stopped.' }
          : null,
      }))
      return
    }
    get().cancelPendingAction()
  },

  confirmOrganizeCard: async () => {
    const pending = get().pendingOrganize
    if (!pending || pending.status !== 'ready' || get().busy) return
    const payload = formatOrganizeCardForSubmit(pending.card)
    set({ pendingOrganize: null })
    await get().submitUtterance(payload)
  },

  cancelOrganizeCard: () => {
    if (!get().pendingOrganize) return
    set({
      pendingOrganize: null,
      awaitingSendOrOrganize: Boolean(get().composerDraft.trim()),
    })
  },

  regenerateOrganizeCard: async () => {
    if (!get().prefs.organizeBeforeConfirm) return
    const revision = get().organizeRevisionCounter + 1
    set({ organizeRevisionCounter: revision })
    await runOrganizeFromDraft(get, set, revision)
  },

  clearTurns: () => set({ turns: [], pendingAction: null, pendingOrganize: null }),
}))

/** Test helper: reset store between unit tests. */
export function resetVoiceAssistantStoreForTests(): void {
  saveVoiceAssistantPreferences(loadVoiceAssistantPreferences())
  useVoiceAssistantStore.setState({
    prefs: loadVoiceAssistantPreferences(),
    overlayOpen: false,
    listeningStatus: 'off',
    micPermission: 'unknown',
    turns: [],
    pendingAction: null,
    pendingOrganize: null,
    organizeRevisionCounter: 0,
    composerDraft: '',
    dictationSessionId: 0,
    dictationPhase: 'idle',
    awaitingSendOrOrganize: false,
    busy: false,
    inFlightEpoch: 0,
    lastInvokeSource: null,
    wakeSpotterActive: false,
    cuProgress: null,
  })
}

async function runDesktopComputerUseFromVoice(
  get: () => VoiceAssistantStore,
  set: (
    partial:
      | Partial<VoiceAssistantStore>
      | ((state: VoiceAssistantStore) => Partial<VoiceAssistantStore>),
  ) => void,
  goal: string,
): Promise<void> {
  const epoch = get().inFlightEpoch
  const { client, project } = useWorkbenchStore.getState()
  if (!client?.runDesktopComputerUse || !project?.projectId) {
    set((state) => ({
      busy: false,
      pendingAction: null,
      turns: [
        ...state.turns,
        makeTurn(
          'assistant',
          'Desktop computer use needs the Project OS desktop app with a loaded project.',
        ),
      ],
    }))
    return
  }

  set({
    busy: true,
    pendingAction: null,
    cuProgress: {
      projectId: project.projectId,
      active: true,
      phase: 'starting',
      toolCallCount: 0,
      message: 'Starting desktop computer use…',
      updatedAt: new Date().toISOString(),
    },
  })

  const pollId = window.setInterval(() => {
    void client.getDesktopComputerUseProgress?.(project.projectId).then((progress) => {
      if (get().inFlightEpoch !== epoch) return
      if (progress) set({ cuProgress: progress })
    })
  }, 400)

  try {
    const result = await client.runDesktopComputerUse({
      projectId: project.projectId,
      goal,
    })
    if (get().inFlightEpoch !== epoch) return
    set((state) => ({
      busy: false,
      cuProgress: null,
      turns: [...state.turns, makeTurn('assistant', result.summary)],
    }))
    if (get().prefs.syncToChat) {
      void syncTurnsToChat(get().turns)
    }
  } catch (error) {
    if (get().inFlightEpoch !== epoch) return
    const message = error instanceof Error ? error.message : String(error)
    set((state) => ({
      busy: false,
      cuProgress: null,
      turns: [
        ...state.turns,
        makeTurn('assistant', `Desktop computer use failed: ${message}`),
      ],
    }))
  } finally {
    window.clearInterval(pollId)
  }
}
