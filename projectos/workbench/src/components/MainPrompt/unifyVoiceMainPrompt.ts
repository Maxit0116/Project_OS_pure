/**
 * Bridges Voice Assistant sessions into the universal Main Prompt Composer.
 * Voice no longer owns a separate floating textarea — `overlayOpen` still drives
 * Whisper dictation / wake lifecycle, while the stacked composer is the only UI.
 */

import { useMainPromptStore } from '../../state/mainPromptStore'
import { useVoiceAssistantStore } from '../../state/voiceAssistantStore'
import { invokeMainPrompt } from './invokeMainPrompt'

/** Open (or focus) the stacked composer for a Voice Assistant session. */
export function ensureComposerOpenForVoice(seedUtterance?: string): void {
  const seed = seedUtterance?.trim() ?? ''
  const main = useMainPromptStore.getState()
  if (!main.open) {
    invokeMainPrompt()
  }
  // Seed after invoke so a fresh draft snapshot does not wipe residual speech.
  if (seed) {
    const next = useMainPromptStore.getState()
    if (next.open) {
      next.setText(seed)
    }
    useVoiceAssistantStore.getState().setComposerDraft(seed)
  } else if (main.open) {
    // Keep both drafts aligned when re-entering conversation mode.
    const text = useMainPromptStore.getState().text
    if (text.trim()) {
      useVoiceAssistantStore.getState().setComposerDraft(text)
    }
  }
}

/** Close voice conversation + stacked composer together. */
export function closeUnifiedPromptComposer(options?: { saveDraft?: boolean }): void {
  const voice = useVoiceAssistantStore.getState()
  if (voice.overlayOpen) {
    voice.closeOverlay()
  }
  const main = useMainPromptStore.getState()
  if (main.open) {
    main.close(options)
  }
}

/** Mirror spoken / typed draft into the main prompt when the unified shell is open. */
export function syncVoiceDraftIntoComposer(text: string): void {
  const main = useMainPromptStore.getState()
  if (!main.open) return
  if (main.text === text) return
  main.setText(text)
}

/** Mirror composer keystrokes into the voice draft while VA conversation is live. */
export function syncComposerTextIntoVoiceDraft(text: string): void {
  const voice = useVoiceAssistantStore.getState()
  if (!voice.overlayOpen) return
  if (voice.composerDraft === text) return
  voice.setComposerDraft(text)
}

export function isVoiceConversationActive(): boolean {
  return useVoiceAssistantStore.getState().overlayOpen
}
