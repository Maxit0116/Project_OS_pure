/**
 * Voice assistant (Siri-like) preferences for Project OS DevTool.
 * LocalStorage-backed; independent of project settings payloads.
 */

export const DEFAULT_VOICE_WAKE_WORD = 'Hey Pure'
export const DEFAULT_VOICE_SHORTCUT = 'Control+Shift+Space'

export interface VoiceAssistantPreferences {
  /**
   * Fixed product wake phrase ("Hey Pure"). Dedicated on-device KWS is trained /
   * configured only for this phrase — Settings must not imply editing changes
   * the detector. Persisted for display/i18n; always normalized to the default.
   */
  wakeWord: string
  /** Renderer keyboard accelerator, e.g. Control+Shift+Space or Meta+Shift+Space. */
  shortcut: string
  /** Continuous wake-word listening (requires microphone permission). */
  alwaysOnListening: boolean
  /** Temporarily mute always-on spotting without clearing the always-on preference. */
  muted: boolean
  /** Sync voice turns into AI Chat in the background (does not force-open the sidebar). */
  syncToChat: boolean
  /**
   * Explicit permission for the voice agent to operate DevTool controls and
   * open/activate other local apps. Even when true, each action still asks for
   * confirmation in the overlay — never silent execution.
   */
  computerUseAllowed: boolean
  /**
   * When true, after the user finishes speaking the assistant organizes the
   * utterance into a confirm-before task card in the voice overlay. Default off:
   * transcript stays in the composer until the user taps Send.
   */
  organizeBeforeConfirm: boolean
}

export const DEFAULT_VOICE_ASSISTANT_PREFERENCES: VoiceAssistantPreferences = {
  wakeWord: DEFAULT_VOICE_WAKE_WORD,
  shortcut: DEFAULT_VOICE_SHORTCUT,
  alwaysOnListening: false,
  muted: false,
  syncToChat: true,
  computerUseAllowed: false,
  organizeBeforeConfirm: false,
}

const PREFS_KEY = 'projectos_voice_assistant_prefs'

function normalizeWakeWord(_raw: unknown): string {
  // Wake phrase is fixed for dedicated KWS — ignore any persisted custom text.
  void _raw
  return DEFAULT_VOICE_WAKE_WORD
}

function normalizeShortcut(raw: unknown): string {
  if (typeof raw !== 'string') return DEFAULT_VOICE_SHORTCUT
  const trimmed = raw.trim()
  if (!trimmed || trimmed.length > 64) return DEFAULT_VOICE_SHORTCUT
  return trimmed
}

export function normalizeVoiceAssistantPreferences(
  input: Partial<VoiceAssistantPreferences> | null | undefined,
): VoiceAssistantPreferences {
  return {
    wakeWord: normalizeWakeWord(input?.wakeWord),
    shortcut: normalizeShortcut(input?.shortcut),
    alwaysOnListening: Boolean(input?.alwaysOnListening),
    muted: Boolean(input?.muted),
    syncToChat: input?.syncToChat ?? DEFAULT_VOICE_ASSISTANT_PREFERENCES.syncToChat,
    computerUseAllowed: Boolean(input?.computerUseAllowed),
    organizeBeforeConfirm: Boolean(input?.organizeBeforeConfirm),
  }
}

export function loadVoiceAssistantPreferences(): VoiceAssistantPreferences {
  try {
    const raw = localStorage.getItem(PREFS_KEY)
    if (!raw) return { ...DEFAULT_VOICE_ASSISTANT_PREFERENCES }
    return normalizeVoiceAssistantPreferences(
      JSON.parse(raw) as Partial<VoiceAssistantPreferences>,
    )
  } catch {
    return { ...DEFAULT_VOICE_ASSISTANT_PREFERENCES }
  }
}

export function saveVoiceAssistantPreferences(prefs: VoiceAssistantPreferences): void {
  try {
    localStorage.setItem(
      PREFS_KEY,
      JSON.stringify(normalizeVoiceAssistantPreferences(prefs)),
    )
  } catch {
    /* ignore quota / private mode */
  }
}
