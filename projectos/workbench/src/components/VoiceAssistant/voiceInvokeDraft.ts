import { DEFAULT_VOICE_SHORTCUT, DEFAULT_VOICE_WAKE_WORD } from '../../preferences/voiceAssistant'
import { parseShortcut } from './parseShortcut'

export type VoiceInvokeDraftError =
  | 'shortcut_empty'
  | 'shortcut_invalid'

export interface VoiceInvokeDraft {
  /** Always the fixed product wake phrase; not editable in Settings. */
  wakeWord: string
  shortcut: string
}

export interface VoiceInvokeDraftValidation {
  ok: boolean
  value: VoiceInvokeDraft
  errors: VoiceInvokeDraftError[]
}

/**
 * Validate in-progress Settings edits for the keyboard shortcut.
 * Wake word is fixed to Hey Pure (dedicated KWS) — not user-editable.
 */
export function validateVoiceInvokeDraft(draft: VoiceInvokeDraft): VoiceInvokeDraftValidation {
  const errors: VoiceInvokeDraftError[] = []
  const shortcutRaw = draft.shortcut.trim()

  if (!shortcutRaw) errors.push('shortcut_empty')
  else if (!parseShortcut(shortcutRaw)) errors.push('shortcut_invalid')

  return {
    ok: errors.length === 0,
    value: {
      wakeWord: DEFAULT_VOICE_WAKE_WORD,
      shortcut: shortcutRaw || DEFAULT_VOICE_SHORTCUT,
    },
    errors,
  }
}

export function voiceInvokeDraftDirty(
  draft: VoiceInvokeDraft,
  saved: VoiceInvokeDraft,
): boolean {
  return draft.shortcut.trim() !== saved.shortcut
}
