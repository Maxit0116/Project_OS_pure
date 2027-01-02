import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('./workbenchStore', () => ({
  useWorkbenchStore: {
    getState: () => ({ client: null, project: null }),
  },
}))

vi.mock('./chatSessionStore', () => ({
  useChatSessionStore: {
    getState: () => ({
      createSession: vi.fn(async () => ''),
    }),
  },
}))

vi.mock('../components/VoiceAssistant/executeVoiceAction', () => ({
  executeVoiceDevToolAction: vi.fn(async () => ({ ok: true })),
  executeVoiceLocalAppAction: vi.fn(async () => ({ ok: true })),
}))

import {
  DEFAULT_VOICE_ASSISTANT_PREFERENCES,
  saveVoiceAssistantPreferences,
} from '../preferences/voiceAssistant'
import {
  resetVoiceAssistantStoreForTests,
  useVoiceAssistantStore,
} from './voiceAssistantStore'

function installMemoryLocalStorage() {
  const store = new Map<string, string>()
  vi.stubGlobal('localStorage', {
    getItem: (key: string) => store.get(key) ?? null,
    setItem: (key: string, value: string) => {
      store.set(key, value)
    },
    removeItem: (key: string) => {
      store.delete(key)
    },
    clear: () => store.clear(),
  })
}

describe('voiceAssistantStore', () => {
  beforeEach(() => {
    installMemoryLocalStorage()
    saveVoiceAssistantPreferences({ ...DEFAULT_VOICE_ASSISTANT_PREFERENCES })
    resetVoiceAssistantStoreForTests()
  })

  afterEach(() => {
    vi.unstubAllGlobals()
    resetVoiceAssistantStoreForTests()
  })

  it('invokes the same overlay from shortcut and wake sources', () => {
    const store = useVoiceAssistantStore.getState()
    store.invokeOverlay('shortcut')
    expect(useVoiceAssistantStore.getState().overlayOpen).toBe(true)
    expect(useVoiceAssistantStore.getState().lastInvokeSource).toBe('shortcut')

    store.closeOverlay()
    store.invokeOverlay('wake')
    expect(useVoiceAssistantStore.getState().overlayOpen).toBe(true)
    expect(useVoiceAssistantStore.getState().lastInvokeSource).toBe('wake')
  })

  it('stopAlwaysOnListening clears listening with no leftover spotter', () => {
    const store = useVoiceAssistantStore.getState()
    store.updatePrefs({ alwaysOnListening: true, muted: false })
    store.setWakeSpotterActive(true)
    store.setListeningStatus('listening')

    store.stopAlwaysOnListening()

    const next = useVoiceAssistantStore.getState()
    expect(next.prefs.alwaysOnListening).toBe(false)
    expect(next.prefs.muted).toBe(false)
    expect(next.wakeSpotterActive).toBe(false)
    expect(next.listeningStatus).toBe('off')
  })

  it('requires computer-use permission before queuing a DevTool action', async () => {
    const store = useVoiceAssistantStore.getState()
    store.invokeOverlay('shortcut')
    await store.submitUtterance('open settings')
    const denied = useVoiceAssistantStore.getState()
    expect(denied.pendingAction).toBeNull()
    expect(denied.turns.at(-1)?.content).toMatch(/Computer use is off/i)

    store.updatePrefs({ computerUseAllowed: true })
    await store.submitUtterance('open settings')
    const pending = useVoiceAssistantStore.getState()
    expect(pending.pendingAction?.kind).toBe('devtool')
    expect(pending.pendingAction?.action.id).toBe('open_settings')
  })

  it('requires computer-use permission before queuing a local-app action', async () => {
    const store = useVoiceAssistantStore.getState()
    store.invokeOverlay('shortcut')
    await store.submitUtterance('open Safari')
    expect(useVoiceAssistantStore.getState().pendingAction).toBeNull()
    expect(useVoiceAssistantStore.getState().turns.at(-1)?.content).toMatch(
      /Computer use is off/i,
    )

    store.updatePrefs({ computerUseAllowed: true })
    await store.submitUtterance('open Safari')
    const pending = useVoiceAssistantStore.getState().pendingAction
    expect(pending?.kind).toBe('local_app')
    if (pending?.kind === 'local_app') {
      expect(pending.action.appName).toBe('Safari')
    }
  })

  it('mute toggles listening status without disabling always-on preference', () => {
    const store = useVoiceAssistantStore.getState()
    store.updatePrefs({ alwaysOnListening: true, muted: false })
    store.setMuted(true)
    expect(useVoiceAssistantStore.getState().prefs.alwaysOnListening).toBe(true)
    expect(useVoiceAssistantStore.getState().prefs.muted).toBe(true)
    expect(useVoiceAssistantStore.getState().listeningStatus).toBe('muted')
    expect(useVoiceAssistantStore.getState().wakeSpotterActive).toBe(false)

    store.setMuted(false)
    expect(useVoiceAssistantStore.getState().listeningStatus).toBe('listening')
    expect(useVoiceAssistantStore.getState().wakeSpotterActive).toBe(true)
  })
})
