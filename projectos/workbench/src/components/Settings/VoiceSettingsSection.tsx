import { useEffect, useState } from 'react'
import { Mic } from 'lucide-react'
import { useI18n } from '../../i18n'
import {
  DEFAULT_VOICE_SHORTCUT,
  DEFAULT_VOICE_WAKE_WORD,
} from '../../preferences/voiceAssistant'
import { useVoiceAssistantStore } from '../../state/voiceAssistantStore'
import { formatShortcutLabel } from '../VoiceAssistant/parseShortcut'
import {
  validateVoiceInvokeDraft,
  voiceInvokeDraftDirty,
  type VoiceInvokeDraftError,
} from '../VoiceAssistant/voiceInvokeDraft'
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
  const listeningStatus = useVoiceAssistantStore((s) => s.listeningStatus)
  const updatePrefs = useVoiceAssistantStore((s) => s.updatePrefs)
  const enableAlwaysOnListening = useVoiceAssistantStore((s) => s.enableAlwaysOnListening)
  const stopAlwaysOnListening = useVoiceAssistantStore((s) => s.stopAlwaysOnListening)
  const setMuted = useVoiceAssistantStore((s) => s.setMuted)
  const requestMicAccess = useVoiceAssistantStore((s) => s.requestMicAccess)
  const refreshMicPermission = useVoiceAssistantStore((s) => s.refreshMicPermission)
  const invokeOverlay = useVoiceAssistantStore((s) => s.invokeOverlay)

  const [wakeDraft, setWakeDraft] = useState(prefs.wakeWord)
  const [shortcutDraft, setShortcutDraft] = useState(prefs.shortcut)
  const [draftErrors, setDraftErrors] = useState<VoiceInvokeDraftError[]>([])

  useEffect(() => {
    setWakeDraft(prefs.wakeWord)
    setShortcutDraft(prefs.shortcut)
    setDraftErrors([])
  }, [prefs.wakeWord, prefs.shortcut])

  useEffect(() => {
    void refreshMicPermission()
  }, [refreshMicPermission])

  const isMac =
    typeof navigator !== 'undefined' && /mac/i.test(navigator.platform || navigator.userAgent)

  const dirty = voiceInvokeDraftDirty(
    { wakeWord: wakeDraft, shortcut: shortcutDraft },
    { wakeWord: prefs.wakeWord, shortcut: prefs.shortcut },
  )

  const micLabel =
    micPermission === 'granted'
      ? ts('voiceAssistant.micGranted')
      : micPermission === 'denied'
        ? ts('voiceAssistant.micDenied')
        : micPermission === 'unsupported'
          ? ts('voiceAssistant.micUnsupported')
          : ts('voiceAssistant.micUnknown')

  const listeningDescription = (() => {
    if (prefs.muted) return ts('voiceAssistant.statusMuted')
    if (listeningStatus === 'preparing') return ts('voiceAssistant.statusPreparing')
    if (listeningStatus === 'unavailable') return ts('voiceAssistant.statusUnavailable')
    if (listeningStatus === 'permission_needed') return ts('voiceAssistant.statusNeedMic')
    if (wakeSpotterActive || listeningStatus === 'listening') {
      return ts('voiceAssistant.statusListening')
    }
    return ts('voiceAssistant.statusOff')
  })()

  const errorLabel = (code: VoiceInvokeDraftError): string => {
    switch (code) {
      case 'wake_empty':
        return ts('voiceAssistant.wakeWordEmptyError')
      case 'wake_too_long':
        return ts('voiceAssistant.wakeWordTooLongError')
      case 'shortcut_empty':
        return ts('voiceAssistant.shortcutEmptyError')
      case 'shortcut_invalid':
        return ts('voiceAssistant.shortcutInvalidError')
    }
  }

  const onConfirmInvokeDraft = () => {
    const result = validateVoiceInvokeDraft({
      wakeWord: wakeDraft,
      shortcut: shortcutDraft,
    })
    if (!result.ok) {
      setDraftErrors(result.errors)
      return
    }
    setDraftErrors([])
    setWakeDraft(result.value.wakeWord)
    setShortcutDraft(result.value.shortcut)
    updatePrefs({
      wakeWord: result.value.wakeWord,
      shortcut: result.value.shortcut,
    })
  }

  const onCancelInvokeDraft = () => {
    setWakeDraft(prefs.wakeWord)
    setShortcutDraft(prefs.shortcut)
    setDraftErrors([])
  }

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
            onChange={(event) => {
              setWakeDraft(event.target.value)
              setDraftErrors((prev) =>
                prev.filter((e) => e !== 'wake_empty' && e !== 'wake_too_long'),
              )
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
            onChange={(event) => {
              setShortcutDraft(event.target.value)
              setDraftErrors((prev) =>
                prev.filter((e) => e !== 'shortcut_empty' && e !== 'shortcut_invalid'),
              )
            }}
          />
        </SettingsRow>
        {draftErrors.length > 0 ? (
          <SettingsRow
            title={ts('voiceAssistant.invokeDraftErrors')}
            description={draftErrors.map((code) => errorLabel(code)).join(' ')}
          />
        ) : null}
        <SettingsRow title={ts('voiceAssistant.invokeDraftActions')}>
          <div className={styles.rowActions}>
            <Button
              variant="primary"
              size="sm"
              disabled={!dirty}
              onClick={onConfirmInvokeDraft}
            >
              {ts('voiceAssistant.confirmInvokeDraft')}
            </Button>
            <Button
              variant="secondary"
              size="sm"
              disabled={!dirty}
              onClick={onCancelInvokeDraft}
            >
              {ts('voiceAssistant.cancelInvokeDraft')}
            </Button>
          </div>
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
        {micPermission === 'denied' || listeningStatus === 'permission_needed' ? (
          <SettingsRow
            title={ts('voiceAssistant.permissionHelpTitle')}
            description={ts('voiceAssistant.permissionHelpMic')}
          />
        ) : null}
        {listeningStatus === 'unavailable' ? (
          <SettingsRow
            title={ts('voiceAssistant.permissionHelpTitle')}
            description={ts('voiceAssistant.permissionHelpSpeech')}
          />
        ) : null}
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
              description={listeningDescription}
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
