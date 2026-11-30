import { useEffect, useState } from 'react'
import { Mic } from 'lucide-react'
import { useI18n } from '../../i18n'
import {
  DEFAULT_VOICE_SHORTCUT,
  DEFAULT_VOICE_WAKE_WORD,
} from '../../preferences/voiceAssistant'
import { useVoiceAssistantStore } from '../../state/voiceAssistantStore'
import { formatShortcutLabel } from '../VoiceAssistant/parseShortcut'
import Button from '../ui/Button'
import TextInput from '../ui/TextInput'
import PresentationModeToggle from './PresentationModeToggle'
import SettingsGroup from './SettingsGroup'
import SettingsRow from './SettingsRow'
import styles from './SettingsPanel.module.css'

export default function VoiceSettingsSection() {
  const { ts } = useI18n()
  const prefs = useVoiceAssistantStore((s) => s.prefs)
  const micPermission = useVoiceAssistantStore((s) => s.micPermission)
  const wakeSpotterActive = useVoiceAssistantStore((s) => s.wakeSpotterActive)
  const updatePrefs = useVoiceAssistantStore((s) => s.updatePrefs)
  const enableAlwaysOnListening = useVoiceAssistantStore((s) => s.enableAlwaysOnListening)
  const stopAlwaysOnListening = useVoiceAssistantStore((s) => s.stopAlwaysOnListening)
  const setMuted = useVoiceAssistantStore((s) => s.setMuted)
  const requestMicAccess = useVoiceAssistantStore((s) => s.requestMicAccess)
  const refreshMicPermission = useVoiceAssistantStore((s) => s.refreshMicPermission)
  const invokeOverlay = useVoiceAssistantStore((s) => s.invokeOverlay)

  const [wakeDraft, setWakeDraft] = useState(prefs.wakeWord)
  const [shortcutDraft, setShortcutDraft] = useState(prefs.shortcut)

  useEffect(() => {
    setWakeDraft(prefs.wakeWord)
    setShortcutDraft(prefs.shortcut)
  }, [prefs.wakeWord, prefs.shortcut])

  useEffect(() => {
    void refreshMicPermission()
  }, [refreshMicPermission])

  const isMac =
    typeof navigator !== 'undefined' && /mac/i.test(navigator.platform || navigator.userAgent)

  const micLabel =
    micPermission === 'granted'
      ? ts('voiceAssistant.micGranted')
      : micPermission === 'denied'
        ? ts('voiceAssistant.micDenied')
        : micPermission === 'unsupported'
          ? ts('voiceAssistant.micUnsupported')
          : ts('voiceAssistant.micUnknown')

  return (
    <section className={styles.section}>
      <SettingsGroup label={ts('voiceAssistant.settingsGroupInvoke')}>
        <SettingsRow
          title={ts('voiceAssistant.wakeWord')}
          description={ts('voiceAssistant.wakeWordDesc', {
            defaultWake: DEFAULT_VOICE_WAKE_WORD,
          })}
          stacked
        >
          <TextInput
            value={wakeDraft}
            aria-label={ts('voiceAssistant.wakeWord')}
            onChange={(event) => setWakeDraft(event.target.value)}
            onBlur={() => {
              const next = wakeDraft.trim() || DEFAULT_VOICE_WAKE_WORD
              setWakeDraft(next)
              updatePrefs({ wakeWord: next })
            }}
          />
        </SettingsRow>
        <SettingsRow
          title={ts('voiceAssistant.shortcut')}
          description={ts('voiceAssistant.shortcutDesc', {
            defaultShortcut: formatShortcutLabel(DEFAULT_VOICE_SHORTCUT, isMac),
          })}
          stacked
        >
          <TextInput
            value={shortcutDraft}
            aria-label={ts('voiceAssistant.shortcut')}
            placeholder="Control+Shift+Space"
            onChange={(event) => setShortcutDraft(event.target.value)}
            onBlur={() => {
              const next = shortcutDraft.trim() || DEFAULT_VOICE_SHORTCUT
              setShortcutDraft(next)
              updatePrefs({ shortcut: next })
            }}
          />
        </SettingsRow>
        <SettingsRow title={ts('voiceAssistant.tryNow')}>
          <Button variant="secondary" size="sm" onClick={() => invokeOverlay('settings_test')}>
            {ts('voiceAssistant.openOverlay')}
          </Button>
        </SettingsRow>
      </SettingsGroup>

      <SettingsGroup label={ts('voiceAssistant.settingsGroupListening')}>
        <PresentationModeToggle
          checked={prefs.alwaysOnListening}
          label={ts('voiceAssistant.alwaysOn')}
          description={ts('voiceAssistant.alwaysOnDesc')}
          onChange={(checked) => {
            if (checked) void enableAlwaysOnListening()
            else stopAlwaysOnListening()
          }}
        />
        <SettingsRow title={ts('voiceAssistant.microphone')} description={micLabel}>
          <Button
            variant="secondary"
            size="sm"
            onClick={() => void requestMicAccess()}
          >
            <Mic size={14} aria-hidden />
            {ts('voiceAssistant.requestMic')}
          </Button>
        </SettingsRow>
        {prefs.alwaysOnListening ? (
          <>
            <PresentationModeToggle
              checked={prefs.muted}
              label={ts('voiceAssistant.mute')}
              description={ts('voiceAssistant.muteDesc')}
              onChange={setMuted}
            />
            <SettingsRow
              title={ts('voiceAssistant.listeningState')}
              description={
                wakeSpotterActive
                  ? ts('voiceAssistant.statusListening')
                  : prefs.muted
                    ? ts('voiceAssistant.statusMuted')
                    : ts('voiceAssistant.statusOff')
              }
            >
              <Button variant="danger" size="sm" onClick={() => stopAlwaysOnListening()}>
                {ts('voiceAssistant.stopListening')}
              </Button>
            </SettingsRow>
          </>
        ) : null}
      </SettingsGroup>

      <SettingsGroup label={ts('voiceAssistant.settingsGroupAgent')}>
        <PresentationModeToggle
          checked={prefs.computerUseAllowed}
          label={ts('voiceAssistant.computerUse')}
          description={ts('voiceAssistant.computerUseDesc')}
          onChange={(checked) => updatePrefs({ computerUseAllowed: checked })}
        />
        <PresentationModeToggle
          checked={prefs.syncToChat}
          label={ts('voiceAssistant.syncToChat')}
          description={ts('voiceAssistant.syncToChatDesc')}
          onChange={(checked) => updatePrefs({ syncToChat: checked })}
        />
      </SettingsGroup>
    </section>
  )
}
