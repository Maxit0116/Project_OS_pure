import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const askAgent = vi.fn()

vi.mock('./workbenchStore', () => ({
  useWorkbenchStore: {
    getState: () => ({
      client: { askAgent },
      project: { projectId: 'proj_test' },
    }),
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

describe('post-wake dictation + organize card store', () => {
  beforeEach(() => {
    installMemoryLocalStorage()
    saveVoiceAssistantPreferences({ ...DEFAULT_VOICE_ASSISTANT_PREFERENCES, syncToChat: false })
    resetVoiceAssistantStoreForTests()
    askAgent.mockReset()
  })

  afterEach(() => {
    vi.unstubAllGlobals()
    resetVoiceAssistantStoreForTests()
  })

  it('auto-marks dictation starting when overlay opens from shortcut or wake', () => {
    const store = useVoiceAssistantStore.getState()
    store.invokeOverlay('shortcut')
    expect(useVoiceAssistantStore.getState().overlayOpen).toBe(true)
    expect(useVoiceAssistantStore.getState().dictationPhase).toBe('starting')
    expect(useVoiceAssistantStore.getState().dictationSessionId).toBe(1)

    store.closeOverlay()
    store.invokeOverlay('wake')
    expect(useVoiceAssistantStore.getState().overlayOpen).toBe(true)
    expect(useVoiceAssistantStore.getState().dictationPhase).toBe('starting')
    expect(useVoiceAssistantStore.getState().dictationSessionId).toBe(2)
  })

  it('wires a running transcript into the composer draft', () => {
    const store = useVoiceAssistantStore.getState()
    store.invokeOverlay('shortcut')
    store.applyDictationTranscript('open settings')
    expect(useVoiceAssistantStore.getState().composerDraft).toBe('open settings')
    store.applyDictationTranscript('open settings and terminal')
    expect(useVoiceAssistantStore.getState().composerDraft).toBe('open settings and terminal')
  })

  it('does not auto-submit when organize setting is off after speech ends', async () => {
    const store = useVoiceAssistantStore.getState()
    expect(store.prefs.organizeBeforeConfirm).toBe(false)
    store.invokeOverlay('shortcut')
    store.applyDictationTranscript('open settings')
    store.finishDictationUtterance('open settings')

    const next = useVoiceAssistantStore.getState()
    expect(next.pendingOrganize).toBeNull()
    expect(next.turns).toHaveLength(0)
    expect(next.composerDraft).toBe('open settings')
    expect(next.awaitingSendOrOrganize).toBe(true)
    expect(askAgent).not.toHaveBeenCalled()
  })

  it('generates an organize card only when the setting is on and speech has ended', async () => {
    askAgent.mockResolvedValue({
      answer: JSON.stringify({
        summary: 'Open Settings',
        checklist: ['Open the Settings panel'],
      }),
    })
    const store = useVoiceAssistantStore.getState()
    store.updatePrefs({ organizeBeforeConfirm: true })
    store.invokeOverlay('wake')
    store.applyDictationTranscript('please open settings')
    store.finishDictationUtterance('please open settings')

    await vi.waitFor(() => {
      expect(useVoiceAssistantStore.getState().pendingOrganize?.status).toBe('ready')
    })
    const pending = useVoiceAssistantStore.getState().pendingOrganize
    expect(pending?.status).toBe('ready')
    if (pending?.status === 'ready') {
      expect(pending.card.summary).toBe('Open Settings')
      expect(pending.card.checklist).toEqual(['Open the Settings panel'])
    }
    expect(useVoiceAssistantStore.getState().turns).toHaveLength(0)
  })

  it('confirm executes the organized card once via submitUtterance', async () => {
    askAgent.mockResolvedValue({
      answer: JSON.stringify({
        summary: 'Open Settings',
        checklist: ['Open Settings'],
      }),
    })
    const store = useVoiceAssistantStore.getState()
    store.updatePrefs({ organizeBeforeConfirm: true, computerUseAllowed: true })
    store.invokeOverlay('shortcut')
    store.finishDictationUtterance('open settings')
    await vi.waitFor(() => {
      expect(useVoiceAssistantStore.getState().pendingOrganize?.status).toBe('ready')
    })

    await store.confirmOrganizeCard()
    const next = useVoiceAssistantStore.getState()
    expect(next.pendingOrganize).toBeNull()
    expect(next.turns.some((t) => t.role === 'user')).toBe(true)
    expect(next.pendingAction?.kind).toBe('devtool')
  })

  it('cancel does not execute and leaves the transcript for revision', async () => {
    askAgent.mockResolvedValue({
      answer: JSON.stringify({
        summary: 'Open Settings',
        checklist: ['Open Settings'],
      }),
    })
    const store = useVoiceAssistantStore.getState()
    store.updatePrefs({ organizeBeforeConfirm: true })
    store.finishDictationUtterance('open settings')
    await vi.waitFor(() => {
      expect(useVoiceAssistantStore.getState().pendingOrganize?.status).toBe('ready')
    })

    store.cancelOrganizeCard()
    const next = useVoiceAssistantStore.getState()
    expect(next.pendingOrganize).toBeNull()
    expect(next.turns).toHaveLength(0)
    expect(next.composerDraft).toBe('open settings')
  })

  it('revision from more speech regenerates the card and requires a new confirm', async () => {
    askAgent
      .mockResolvedValueOnce({
        answer: JSON.stringify({
          summary: 'Open Settings',
          checklist: ['Open Settings'],
        }),
      })
      .mockResolvedValueOnce({
        answer: JSON.stringify({
          summary: 'Open Settings and Terminal',
          checklist: ['Open Settings', 'Toggle terminal'],
        }),
      })

    const store = useVoiceAssistantStore.getState()
    store.updatePrefs({ organizeBeforeConfirm: true })
    store.finishDictationUtterance('open settings')
    await vi.waitFor(() => {
      expect(useVoiceAssistantStore.getState().pendingOrganize?.status).toBe('ready')
    })
    const firstRevision =
      useVoiceAssistantStore.getState().pendingOrganize?.status === 'ready'
        ? useVoiceAssistantStore.getState().pendingOrganize!.card.revision
        : 0

    // More speech while a card is showing drops the card (revision path).
    store.applyDictationTranscript('open settings and toggle terminal')
    expect(useVoiceAssistantStore.getState().pendingOrganize).toBeNull()

    store.finishDictationUtterance('open settings and toggle terminal')
    await vi.waitFor(() => {
      expect(useVoiceAssistantStore.getState().pendingOrganize?.status).toBe('ready')
    })
    const pending = useVoiceAssistantStore.getState().pendingOrganize
    expect(pending?.status).toBe('ready')
    if (pending?.status === 'ready') {
      expect(pending.card.revision).toBeGreaterThan(firstRevision)
      expect(pending.card.checklist).toEqual(['Open Settings', 'Toggle terminal'])
    }
    expect(useVoiceAssistantStore.getState().turns).toHaveLength(0)
  })

  it('typed revision clears a ready card until a new confirm', async () => {
    askAgent.mockResolvedValue({
      answer: JSON.stringify({
        summary: 'Open Settings',
        checklist: ['Open Settings'],
      }),
    })
    const store = useVoiceAssistantStore.getState()
    store.updatePrefs({ organizeBeforeConfirm: true })
    store.finishDictationUtterance('open settings')
    await vi.waitFor(() => {
      expect(useVoiceAssistantStore.getState().pendingOrganize?.status).toBe('ready')
    })

    store.setComposerDraft('open settings and also open safari')
    expect(useVoiceAssistantStore.getState().pendingOrganize).toBeNull()
    expect(useVoiceAssistantStore.getState().turns).toHaveLength(0)
  })

  it('shows an honest error when no model can organize', async () => {
    askAgent.mockRejectedValue(new Error('offline'))
    // Simulate missing askAgent by temporarily swapping getState — covered via failed parse path.
    const store = useVoiceAssistantStore.getState()
    store.updatePrefs({ organizeBeforeConfirm: true })
    store.finishDictationUtterance('do something useful')
    await vi.waitFor(() => {
      expect(useVoiceAssistantStore.getState().pendingOrganize?.status).toBe('error')
    })
    const pending = useVoiceAssistantStore.getState().pendingOrganize
    expect(pending?.status).toBe('error')
    if (pending?.status === 'error') {
      expect(pending.error).toBe('failed')
    }
  })

  it('closing the overlay restores listening status when always-on remains enabled', () => {
    const store = useVoiceAssistantStore.getState()
    store.updatePrefs({ alwaysOnListening: true, muted: false })
    store.invokeOverlay('shortcut')
    expect(useVoiceAssistantStore.getState().listeningStatus).toBe('conversation')
    store.closeOverlay()
    expect(useVoiceAssistantStore.getState().overlayOpen).toBe(false)
    expect(useVoiceAssistantStore.getState().listeningStatus).toBe('listening')
    expect(useVoiceAssistantStore.getState().dictationPhase).toBe('idle')
  })
})
