import type { Locale } from '../../i18n/types'
import { normalizeWakePhrase } from './wakeWordMatch'

/**
 * Choose a SpeechRecognition / Whisper language hint for wake spotting.
 *
 * Electron's Web Speech path is unreliable; the Whisper spotter usually omits
 * a hard language lock. When a language *is* needed (Web Speech fallback),
 * prefer English if the configured wake phrase is Latin-script so a Chinese
 * UI locale does not force zh ASR over an English wake word like "Hey Pure".
 */
export function wakeSpotterLanguage(locale: Locale, wakeWord: string): string {
  const needle = normalizeWakePhrase(wakeWord)
  const latinHeavy = /^[a-z0-9\s]+$/.test(needle) && /[a-z]/.test(needle)
  if (latinHeavy) return 'en-US'

  if (typeof navigator !== 'undefined') {
    const nav = navigator.language
    if (locale === 'zh' || nav.startsWith('zh')) {
      return nav.startsWith('zh') ? nav : 'zh-CN'
    }
    if (nav) return nav
  }
  return locale === 'zh' ? 'zh-CN' : 'en-US'
}

/** True when desktop should prefer on-device Whisper over Web Speech. */
export function shouldPreferWhisperWakeSpotter(options: {
  isDesktopApp: boolean
  isLocalWhisperAvailable: boolean
  isSpeechRecognitionSupported: boolean
}): boolean {
  if (options.isLocalWhisperAvailable && options.isDesktopApp) return true
  if (options.isLocalWhisperAvailable && !options.isSpeechRecognitionSupported) return true
  return false
}
