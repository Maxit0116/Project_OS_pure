import { Mic, MicOff, Square } from 'lucide-react'
import { useI18n } from '../../i18n'
import { useVoiceAssistantStore } from '../../state/voiceAssistantStore'
import styles from './VoiceListeningBadge.module.css'

/**
 * Compact always-on listening indicator with one-click stop.
 * Hidden while the conversation overlay is open (status lives there instead).
 * Anchored bottom-left so it does not compete with Lab right-edge chrome.
 */
export default function VoiceListeningBadge() {
  const { ts } = useI18n()
  const overlayOpen = useVoiceAssistantStore((s) => s.overlayOpen)
  const alwaysOn = useVoiceAssistantStore((s) => s.prefs.alwaysOnListening)
  const muted = useVoiceAssistantStore((s) => s.prefs.muted)
  const listeningStatus = useVoiceAssistantStore((s) => s.listeningStatus)
  const stopAlwaysOnListening = useVoiceAssistantStore((s) => s.stopAlwaysOnListening)
  const setMuted = useVoiceAssistantStore((s) => s.setMuted)

  if (!alwaysOn || overlayOpen) return null
  if (listeningStatus === 'off') return null

  const label = muted
    ? ts('voiceAssistant.statusMuted')
    : listeningStatus === 'permission_needed'
      ? ts('voiceAssistant.statusNeedMic')
      : listeningStatus === 'preparing'
        ? ts('voiceAssistant.statusPreparing')
        : listeningStatus === 'unavailable'
          ? ts('voiceAssistant.statusUnavailable')
          : ts('voiceAssistant.statusListening')

  return (
    <div className={styles.badge} data-voice-listening-badge="" role="status">
      <span
        className={`${styles.dot} ${
          muted || listeningStatus === 'unavailable' || listeningStatus === 'permission_needed'
            ? styles.dotMuted
            : ''
        }`}
        aria-hidden
      />
      <span>{label}</span>
      <button
        type="button"
        className={styles.stop}
        aria-label={muted ? ts('voiceAssistant.unmute') : ts('voiceAssistant.mute')}
        onClick={() => setMuted(!muted)}
      >
        {muted ? <MicOff size={12} aria-hidden /> : <Mic size={12} aria-hidden />}
      </button>
      <button
        type="button"
        className={styles.stop}
        aria-label={ts('voiceAssistant.stopListening')}
        onClick={() => stopAlwaysOnListening()}
      >
        <Square size={12} aria-hidden />
      </button>
    </div>
  )
}
