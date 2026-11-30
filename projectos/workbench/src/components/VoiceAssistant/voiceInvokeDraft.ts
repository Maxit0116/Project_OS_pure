import {
  DEFAULT_VOICE_SHORTCUT,
  DEFAULT_VOICE_WAKE_WORD,
} from '../../preferences/voiceAssistant'
import { parseShortcut } from './parseShortcut'

export type VoiceInvokeDraftError =
  | 'wake_empty'
  | 'wake_too_long'
  | 'shortcut_empty'
  | 'shortcut_invalid'

export interface VoiceInvokeDraft {
  wakeWord: string
  shortcut: string
}

export interface VoiceInvokeDraftValidation {
  ok: boolean
  value: VoiceInvokeDraft
  errors: VoiceInvokeDraftError[]
}

/**
 * Validate in-progress Settings edits for wake word + shortcut.
 * Does not fall back to defaults silently — empty / junk fail with errors.
 */
export function validateVoiceInvokeDraft(draft: VoiceInvokeDraft): VoiceInvokeDraftValidation {
  const errors: VoiceInvokeDraftError[] = []
  const wakeRaw = draft.wakeWord.trim().replace(/\s+/g, ' ')
  const shortcutRaw = draft.shortcut.trim()

  if (!wakeRaw) errors.push('wake_empty')
  else if (wakeRaw.length > 64) errors.push('wake_too_long')

  if (!shortcutRaw) errors.push('shortcut_empty')
  else if (!parseShortcut(shortcutRaw)) errors.push('shortcut_invalid')

  return {
    ok: errors.length === 0,
    value: {
      wakeWord: wakeRaw || DEFAULT_VOICE_WAKE_WORD,
      shortcut: shortcutRaw || DEFAULT_VOICE_SHORTCUT,
    },
    errors,
  }
}

export function voiceInvokeDraftDirty(
  draft: VoiceInvokeDraft,
  saved: VoiceInvokeDraft,
): boolean {
  return (
    draft.wakeWord.trim().replace(/\s+/g, ' ') !== saved.wakeWord ||
    draft.shortcut.trim() !== saved.shortcut
  )
}
