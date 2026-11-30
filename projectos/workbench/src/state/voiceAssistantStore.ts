import { create } from 'zustand'
import {
  loadVoiceAssistantPreferences,
  saveVoiceAssistantPreferences,
  type VoiceAssistantPreferences,
} from '../preferences/voiceAssistant'
import {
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
  executeVoiceDevToolAction,
  executeVoiceLocalAppAction,
} from '../components/VoiceAssistant/executeVoiceAction'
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

export interface VoiceTurn {
  id: string
  role: 'user' | 'assistant' | 'system'
  content: string
  timestamp: string
}

export type PendingVoiceAction =
  | { kind: 'devtool'; action: VoiceDevToolAction; utterance: string }
  | { kind: 'local_app'; action: VoiceLocalAppAction; utterance: string }

interface VoiceAssistantStore {
  prefs: VoiceAssistantPreferences
  overlayOpen: boolean
  listeningStatus: VoiceListeningStatus
  micPermission: MicPermissionState
  turns: VoiceTurn[]
  pendingAction: PendingVoiceAction | null
  busy: boolean
  lastInvokeSource: VoiceInvokeSource | null
  /** True while wake-word spotting session is active (tracks leftover listening). */
  wakeSpotterActive: boolean

  hydrate: () => void
  updatePrefs: (patch: Partial<VoiceAssistantPreferences>) => void
  setWakeSpotterActive: (active: boolean) => void
  setListeningStatus: (status: VoiceListeningStatus) => void
  setMicPermission: (state: MicPermissionState) => void

  invokeOverlay: (source: VoiceInvokeSource, seedUtterance?: string) => void
  closeOverlay: () => void

  requestMicAccess: () => Promise<MicPermissionState>
  refreshMicPermission: () => Promise<MicPermissionState>
  setMuted: (muted: boolean) => void
  /** Fully stop always-on listening — persists off and clears mute; no leftover listening. */
  stopAlwaysOnListening: () => void
  enableAlwaysOnListening: () => Promise<MicPermissionState>

  submitUtterance: (text: string) => Promise<void>
  confirmPendingAction: () => Promise<void>
  cancelPendingAction: () => void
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
    'I can help with Project OS DevTool and open other local apps on the desktop. ' +
    'Try “open settings”, “toggle terminal”, or “open Safari”. Computer use requires ' +
    'permission in Settings and a confirmation here. I will not send messages, make ' +
    'purchases, or connect accounts.'
  )
}

function computerUseDeniedTurn(): VoiceTurn {
  return makeTurn(
    'assistant',
    'Computer use is off. Enable “Allow computer use” in Settings → Voice, then ask again. I will still confirm before running anything.',
  )
}

export const useVoiceAssistantStore = create<VoiceAssistantStore>((set, get) => ({
  prefs: loadVoiceAssistantPreferences(),
  overlayOpen: false,
  listeningStatus: 'off',
  micPermission: 'unknown',
  turns: [],
  pendingAction: null,
  busy: false,
  lastInvokeSource: null,
  wakeSpotterActive: false,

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

  invokeOverlay: (source, seedUtterance) => {
    set({
      overlayOpen: true,
      lastInvokeSource: source,
      listeningStatus: 'conversation',
    })
    if (seedUtterance?.trim()) {
      void get().submitUtterance(seedUtterance.trim())
    }
  },

  closeOverlay: () => {
    set({
      overlayOpen: false,
      pendingAction: null,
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
    set({ micPermission: state })
    return state
  },

  setMuted: (muted) => {
    get().updatePrefs({ muted })
    if (!get().prefs.alwaysOnListening) {
      set({ listeningStatus: 'off', wakeSpotterActive: false })
      return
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
    set({
      prefs,
      wakeSpotterActive: false,
      listeningStatus: get().overlayOpen ? 'conversation' : 'off',
    })
  },

  enableAlwaysOnListening: async () => {
    const permission = await get().requestMicAccess()
    if (permission !== 'granted') {
      set({
        listeningStatus: 'permission_needed',
        wakeSpotterActive: false,
      })
      get().updatePrefs({ alwaysOnListening: false })
      return permission
    }
    get().updatePrefs({ alwaysOnListening: true, muted: false })
    set({
      listeningStatus: get().overlayOpen ? 'conversation' : 'listening',
      wakeSpotterActive: !get().overlayOpen,
    })
    return permission
  },

  submitUtterance: async (text) => {
    const trimmed = text.trim()
    if (!trimmed || get().busy) return

    const userTurn = makeTurn('user', trimmed)
    set((state) => ({
      turns: [...state.turns, userTurn],
      busy: true,
      pendingAction: null,
    }))

    if (isDisallowedLocalComputerUseIntent(trimmed)) {
      const refuse = makeTurn(
        'assistant',
        'I will not send messages, make purchases, or connect OAuth/SaaS accounts. I can open a local app or control Project OS DevTool after you confirm.',
      )
      set((state) => ({ turns: [...state.turns, refuse], busy: false }))
      return
    }

    const devToolAction = matchVoiceDevToolAction(trimmed)
    if (devToolAction) {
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

    const reply = await askLocalOrAgent(trimmed)
    const assistantTurn = makeTurn('assistant', reply)
    set((state) => ({
      turns: [...state.turns, assistantTurn],
      busy: false,
    }))

    if (get().prefs.syncToChat) {
      void syncTurnsToChat(get().turns)
    }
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

  clearTurns: () => set({ turns: [], pendingAction: null }),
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
    busy: false,
    lastInvokeSource: null,
    wakeSpotterActive: false,
  })
}
