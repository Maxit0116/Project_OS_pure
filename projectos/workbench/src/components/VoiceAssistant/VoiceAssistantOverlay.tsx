/**
 * Legacy Voice Assistant floating panel — retired in PR B.
 * Conversation UI (turns, organize, CU progress, pending actions) and the
 * editable draft now live in the layered Main Prompt Composer.
 * `overlayOpen` still drives Whisper dictation / wake lifecycle via the store;
 * this component intentionally renders nothing so hosts can keep a stable mount.
 */
export default function VoiceAssistantOverlay() {
  return null
}
