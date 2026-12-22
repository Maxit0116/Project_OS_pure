import { useEffect } from 'react'
import { useVoiceAssistantStore } from '../../state/voiceAssistantStore'
import { preloadLocalWhisper } from '../ChatPanel/voice/localWhisperTranscribe'
import VoiceAssistantOverlay from './VoiceAssistantOverlay'
import VoiceListeningBadge from './VoiceListeningBadge'
import { useVoiceDictation } from './useVoiceDictation'
import { useVoiceShortcut } from './useVoiceShortcut'
import { useWakeWordListener } from './useWakeWordListener'

/**
 * Mounts shortcut + wake-word listeners, post-wake Whisper dictation, and the
 * shared voice overlay surface. Does not open AI Chat or touch Lab right-edge chrome.
 *
 * Default invoke is the keyboard shortcut: the microphone stays closed until a
 * session starts. Always-on wake listening is opt-in and holds the mic itself.
 */
export default function VoiceAssistantHost() {
  const hydrate = useVoiceAssistantStore((s) => s.hydrate)
  const refreshMicPermission = useVoiceAssistantStore((s) => s.refreshMicPermission)
  const alwaysOn = useVoiceAssistantStore((s) => s.prefs.alwaysOnListening)

  useEffect(() => {
    hydrate()
    // Start warming the on-device speech model in the background so the first
    // post-wake dictation does not stall on a 267 MB model download/load.
    preloadLocalWhisper()
    // Query permission without opening a throwaway capture. Always-on acquire
    // happens in useWakeWordListener; shortcut dictation opens the mic only
    // while the overlay is listening.
    void refreshMicPermission()
  }, [hydrate, refreshMicPermission])

  useEffect(() => {
    if (!alwaysOn) return
    void refreshMicPermission()
  }, [alwaysOn, refreshMicPermission])

  useVoiceShortcut()
  useWakeWordListener()
  useVoiceDictation()

  return (
    <>
      <VoiceAssistantOverlay />
      <VoiceListeningBadge />
    </>
  )
}
