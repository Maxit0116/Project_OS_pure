import { useEffect } from 'react'
import { useVoiceAssistantStore } from '../../state/voiceAssistantStore'
import VoiceAssistantOverlay from './VoiceAssistantOverlay'
import VoiceListeningBadge from './VoiceListeningBadge'
import { useVoiceShortcut } from './useVoiceShortcut'
import { useWakeWordListener } from './useWakeWordListener'

/**
 * Mounts shortcut + wake-word listeners and the shared voice overlay surface.
 * Does not open AI Chat or touch Lab right-edge chrome.
 */
export default function VoiceAssistantHost() {
  const hydrate = useVoiceAssistantStore((s) => s.hydrate)
  const refreshMicPermission = useVoiceAssistantStore((s) => s.refreshMicPermission)
  const alwaysOn = useVoiceAssistantStore((s) => s.prefs.alwaysOnListening)

  useEffect(() => {
    hydrate()
    void refreshMicPermission()
  }, [hydrate, refreshMicPermission])

  useEffect(() => {
    if (!alwaysOn) return
    void refreshMicPermission()
  }, [alwaysOn, refreshMicPermission])

  useVoiceShortcut()
  useWakeWordListener()

  return (
    <>
      <VoiceAssistantOverlay />
      <VoiceListeningBadge />
    </>
  )
}
