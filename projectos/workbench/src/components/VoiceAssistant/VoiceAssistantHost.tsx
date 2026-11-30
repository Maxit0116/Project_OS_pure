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
 */
export default function VoiceAssistantHost() {
  const hydrate = useVoiceAssistantStore((s) => s.hydrate)
  const refreshMicPermission = useVoiceAssistantStore((s) => s.refreshMicPermission)
  const requestMicAccess = useVoiceAssistantStore((s) => s.requestMicAccess)
  const alwaysOn = useVoiceAssistantStore((s) => s.prefs.alwaysOnListening)
  const setListeningStatus = useVoiceAssistantStore((s) => s.setListeningStatus)

  useEffect(() => {
    hydrate()
    // Start warming the on-device speech model in the background so the first
    // post-wake dictation does not stall on a 267 MB model download/load.
    preloadLocalWhisper()
    const { prefs } = useVoiceAssistantStore.getState()
    if (prefs.alwaysOnListening) {
      // Query alone often returns 'unknown'/'prompt' in Electron even after a
      // prior grant. Re-request so the spotter can actually start after restart.
      void requestMicAccess().then((state) => {
        if (state !== 'granted') {
          setListeningStatus('permission_needed')
        }
      })
    } else {
      void refreshMicPermission()
    }
  }, [hydrate, refreshMicPermission, requestMicAccess, setListeningStatus])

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
