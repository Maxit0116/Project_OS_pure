import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import {
  DEFAULT_VOICE_ASSISTANT_PREFERENCES,
  DEFAULT_VOICE_SHORTCUT,
  DEFAULT_VOICE_WAKE_WORD,
  loadVoiceAssistantPreferences,
  normalizeVoiceAssistantPreferences,
  saveVoiceAssistantPreferences,
} from './voiceAssistant'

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
  return store
}

describe('voiceAssistant preferences', () => {
  beforeEach(() => {
    installMemoryLocalStorage()
  })

  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it('defaults to Hey Pure wake word and Control+Shift+Space shortcut', () => {
    const prefs = loadVoiceAssistantPreferences()
    expect(prefs.wakeWord).toBe(DEFAULT_VOICE_WAKE_WORD)
    expect(prefs.shortcut).toBe(DEFAULT_VOICE_SHORTCUT)
    expect(prefs.alwaysOnListening).toBe(false)
    expect(prefs.computerUseAllowed).toBe(false)
    expect(prefs.organizeBeforeConfirm).toBe(false)
  })

  it('defaults organize-before-confirm off and round-trips when enabled', () => {
    expect(loadVoiceAssistantPreferences().organizeBeforeConfirm).toBe(false)
    saveVoiceAssistantPreferences({
      ...DEFAULT_VOICE_ASSISTANT_PREFERENCES,
      organizeBeforeConfirm: true,
    })
    expect(loadVoiceAssistantPreferences().organizeBeforeConfirm).toBe(true)
  })

  it('round-trips shortcut but always normalizes wake word to Hey Pure', () => {
    saveVoiceAssistantPreferences({
      ...DEFAULT_VOICE_ASSISTANT_PREFERENCES,
      wakeWord: 'Okay Pure',
      shortcut: 'Meta+Shift+V',
      alwaysOnListening: true,
      computerUseAllowed: true,
    })
    const loaded = loadVoiceAssistantPreferences()
    expect(loaded.wakeWord).toBe(DEFAULT_VOICE_WAKE_WORD)
    expect(loaded.shortcut).toBe('Meta+Shift+V')
    expect(loaded.alwaysOnListening).toBe(true)
    expect(loaded.computerUseAllowed).toBe(true)
  })

  it('rejects empty wake words and falls back to product default', () => {
    expect(normalizeVoiceAssistantPreferences({ wakeWord: '   ' }).wakeWord).toBe(
      DEFAULT_VOICE_WAKE_WORD,
    )
  })

  it('persists stop-listening as alwaysOnListening false with no leftover mute-only state required', () => {
    saveVoiceAssistantPreferences({
      ...DEFAULT_VOICE_ASSISTANT_PREFERENCES,
      alwaysOnListening: true,
      muted: true,
    })
    saveVoiceAssistantPreferences({
      ...loadVoiceAssistantPreferences(),
      alwaysOnListening: false,
      muted: false,
    })
    const loaded = loadVoiceAssistantPreferences()
    expect(loaded.alwaysOnListening).toBe(false)
    expect(loaded.muted).toBe(false)
  })
})
