import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('../../state/mainPromptSurfaceRegistry', () => ({
  capturePromptSnapshot: () => ({
    projectId: 'p1',
    surfaceId: 'function-map',
    title: 'Function Map',
    refs: [],
  }),
  getLastMainPromptSurface: () => 'function-map',
  presentationForSnapshot: () => ({
    targetId: 'function-map',
    title: 'Function Map',
    placeholder: 'Ask…',
    capability: 'chat',
  }),
  primaryRefId: () => null,
  resolveActivePromptSurface: () => 'function-map',
}))

vi.mock('./mainPromptContext', () => ({
  hasBlockingModal: () => false,
  isHiddenPromptSurfaceElement: () => false,
}))

vi.mock('../../appMenu/commandPaletteController', () => ({
  dispatchCommandPalette: vi.fn(),
}))

vi.mock('./mainPromptDrafts', () => ({
  clearMainPromptDraft: vi.fn(),
  loadMainPromptDraft: () => '',
  saveMainPromptDraft: vi.fn(),
}))

import {
  DEFAULT_VOICE_ASSISTANT_PREFERENCES,
  saveVoiceAssistantPreferences,
} from '../../preferences/voiceAssistant'
import { useMainPromptStore } from '../../state/mainPromptStore'
import {
  resetVoiceAssistantStoreForTests,
  useVoiceAssistantStore,
} from '../../state/voiceAssistantStore'
import {
  closeUnifiedPromptComposer,
  ensureComposerOpenForVoice,
  syncComposerTextIntoVoiceDraft,
  syncVoiceDraftIntoComposer,
} from './unifyVoiceMainPrompt'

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

function resetMainPrompt() {
  useMainPromptStore.setState({
    open: false,
    text: '',
    snapshot: null,
    presentation: null,
    submitStatus: 'idle',
    error: null,
    restoreFocus: null,
    lockedTarget: null,
    previewDecision: null,
    confirmedDecision: null,
    routePhase: 'composing',
    requestId: null,
    inputVersion: 0,
    returnPoint: null,
    fillNotice: null,
  })
}

function openMainPromptForTest(text = '') {
  useMainPromptStore.setState({
    open: true,
    text,
    snapshot: {
      projectId: 'p1',
      surfaceId: 'function-map',
      title: 'Function Map',
      refs: [],
    } as never,
    presentation: {
      targetId: 'function-map',
      title: 'Function Map',
      placeholder: 'Ask…',
      capability: 'chat',
    } as never,
    submitStatus: 'idle',
    error: null,
  })
}

describe('unifyVoiceMainPrompt', () => {
  const dispatchEvent = vi.fn()

  beforeEach(() => {
    installMemoryLocalStorage()
    saveVoiceAssistantPreferences({ ...DEFAULT_VOICE_ASSISTANT_PREFERENCES })
    resetVoiceAssistantStoreForTests()
    resetMainPrompt()
    dispatchEvent.mockReset()
    vi.stubGlobal('document', { activeElement: null })
    vi.stubGlobal('window', {
      dispatchEvent,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    })
  })

  afterEach(async () => {
    // Allow invokeOverlay's lazy unify import to settle before unstubbing window.
    await Promise.resolve()
    await Promise.resolve()
    vi.unstubAllGlobals()
    resetVoiceAssistantStoreForTests()
    resetMainPrompt()
  })

  it('allows the stacked composer to open while a voice conversation session is live', () => {
    useVoiceAssistantStore.setState({ overlayOpen: true, listeningStatus: 'conversation' })
    // Formerly mainPromptStore.invoke() returned false when overlayOpen; the shells are unified.
    openMainPromptForTest()
    expect(useMainPromptStore.getState().open).toBe(true)
    expect(useVoiceAssistantStore.getState().overlayOpen).toBe(true)
  })

  it('closing main prompt also ends the voice conversation session', () => {
    useVoiceAssistantStore.setState({ overlayOpen: true, listeningStatus: 'conversation' })
    openMainPromptForTest()
    expect(useMainPromptStore.getState().open).toBe(true)
    expect(useVoiceAssistantStore.getState().overlayOpen).toBe(true)

    useMainPromptStore.getState().close({ saveDraft: false })
    expect(useMainPromptStore.getState().open).toBe(false)
    expect(useVoiceAssistantStore.getState().overlayOpen).toBe(false)
  })

  it('keeps voice and composer drafts aligned in both directions', () => {
    openMainPromptForTest()
    useVoiceAssistantStore.setState({ overlayOpen: true, composerDraft: '' })

    syncComposerTextIntoVoiceDraft('hello from composer')
    expect(useVoiceAssistantStore.getState().composerDraft).toBe('hello from composer')

    syncVoiceDraftIntoComposer('spoken revision')
    expect(useMainPromptStore.getState().text).toBe('spoken revision')
  })

  it('closeUnifiedPromptComposer dismisses both shells', () => {
    openMainPromptForTest()
    useVoiceAssistantStore.setState({ overlayOpen: true, listeningStatus: 'conversation' })
    closeUnifiedPromptComposer({ saveDraft: false })
    expect(useMainPromptStore.getState().open).toBe(false)
    expect(useVoiceAssistantStore.getState().overlayOpen).toBe(false)
  })

  it('ensureComposerOpenForVoice dispatches the main-prompt invoke event and seeds draft', () => {
    ensureComposerOpenForVoice('seed phrase')
    expect(dispatchEvent).toHaveBeenCalled()
    const event = dispatchEvent.mock.calls[0]?.[0] as Event
    expect(event.type).toBe('projectos:main-prompt-invoke')
    expect(useVoiceAssistantStore.getState().composerDraft).toBe('seed phrase')
  })
})
