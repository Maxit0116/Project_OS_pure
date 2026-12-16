import { useEffect, useRef } from 'react'
import { Mic, MicOff, Square, X } from 'lucide-react'
import { useAutoResizeTextarea } from '../../hooks/useAutoResizeTextarea'
import { useI18n } from '../../i18n'
import ComposerSendStopButton from '../ChatPanel/composer/ComposerSendStopButton'
import { handleComposerReactKeyDown } from '../ChatPanel/composer/composerKeyboard'
import { useLocalWhisperStatus } from '../ChatPanel/voice/useLocalWhisperStatus'
import { useVoiceAssistantStore } from '../../state/voiceAssistantStore'
import {
  handleTopmostOverlayEscape,
  registerOverlay,
} from '../overlays/overlayStack'
import Button from '../ui/Button'
import { finishVoiceDictationNow } from './useVoiceDictation'
import styles from './VoiceAssistantOverlay.module.css'

export default function VoiceAssistantOverlay() {
  const { ts } = useI18n()
  const open = useVoiceAssistantStore((s) => s.overlayOpen)
  const turns = useVoiceAssistantStore((s) => s.turns)
  const pendingAction = useVoiceAssistantStore((s) => s.pendingAction)
  const pendingOrganize = useVoiceAssistantStore((s) => s.pendingOrganize)
  const composerDraft = useVoiceAssistantStore((s) => s.composerDraft)
  const dictationPhase = useVoiceAssistantStore((s) => s.dictationPhase)
  const busy = useVoiceAssistantStore((s) => s.busy)
  const cuProgress = useVoiceAssistantStore((s) => s.cuProgress)
  const prefs = useVoiceAssistantStore((s) => s.prefs)
  const listeningStatus = useVoiceAssistantStore((s) => s.listeningStatus)
  const closeOverlay = useVoiceAssistantStore((s) => s.closeOverlay)
  const setComposerDraft = useVoiceAssistantStore((s) => s.setComposerDraft)
  const sendComposerDraft = useVoiceAssistantStore((s) => s.sendComposerDraft)
  const confirmPendingAction = useVoiceAssistantStore((s) => s.confirmPendingAction)
  const cancelPendingAction = useVoiceAssistantStore((s) => s.cancelPendingAction)
  const confirmOrganizeCard = useVoiceAssistantStore((s) => s.confirmOrganizeCard)
  const cancelOrganizeCard = useVoiceAssistantStore((s) => s.cancelOrganizeCard)
  const regenerateOrganizeCard = useVoiceAssistantStore((s) => s.regenerateOrganizeCard)
  const setMuted = useVoiceAssistantStore((s) => s.setMuted)
  const stopAlwaysOnListening = useVoiceAssistantStore((s) => s.stopAlwaysOnListening)

  const textareaRef = useAutoResizeTextarea(composerDraft, 160)
  const turnsRef = useRef<HTMLDivElement>(null)
  const whisperStatus = useLocalWhisperStatus()
  const overlayTokenRef = useRef(Symbol('voice-assistant'))

  useEffect(() => {
    if (!open) return
    return registerOverlay(overlayTokenRef.current)
  }, [open])

  useEffect(() => {
    if (!open) return
    const onKey = (event: KeyboardEvent) => {
      handleTopmostOverlayEscape(event, overlayTokenRef.current, closeOverlay)
    }
    window.addEventListener('keydown', onKey, true)
    return () => window.removeEventListener('keydown', onKey, true)
  }, [open, closeOverlay])

  useEffect(() => {
    if (!open) return
    const timer = window.setTimeout(() => textareaRef.current?.focus(), 0)
    return () => window.clearTimeout(timer)
  }, [open, textareaRef])

  useEffect(() => {
    const el = turnsRef.current
    if (!el) return
    el.scrollTop = el.scrollHeight
  }, [turns, pendingAction, pendingOrganize, cuProgress])

  if (!open) return null

  const statusLabel =
    dictationPhase === 'listening'
      ? ts('voiceAssistant.statusDictating')
      : dictationPhase === 'starting'
        ? whisperStatus.phase === 'loading'
          ? whisperStatus.progress > 0
            ? ts('voiceAssistant.statusDictationModelLoading', {
                percent: Math.round(whisperStatus.progress * 100),
              })
            : ts('voiceAssistant.statusDictationModelLoadingIndeterminate')
          : ts('voiceAssistant.statusDictationPreparing')
        : dictationPhase === 'unavailable'
          ? ts('voiceAssistant.statusDictationUnavailable')
          : listeningStatus === 'listening'
            ? ts('voiceAssistant.statusListening')
            : listeningStatus === 'muted'
              ? ts('voiceAssistant.statusMuted')
              : listeningStatus === 'permission_needed'
                ? ts('voiceAssistant.statusNeedMic')
                : listeningStatus === 'preparing'
                  ? ts('voiceAssistant.statusPreparing')
                  : listeningStatus === 'unavailable'
                    ? ts('voiceAssistant.statusUnavailable')
                    : listeningStatus === 'conversation'
                      ? ts('voiceAssistant.statusConversation')
                      : ts('voiceAssistant.statusOff')

  const statusDotClass =
    dictationPhase === 'listening' || listeningStatus === 'listening'
      ? styles.statusDotListening
      : listeningStatus === 'muted'
        ? styles.statusDotMuted
        : styles.statusDotOff

  const primaryComposerAction = () => {
    if (prefs.organizeBeforeConfirm && pendingOrganize?.status === 'ready') {
      void regenerateOrganizeCard()
      return
    }
    void sendComposerDraft()
  }

  const composerButtonLabel = prefs.organizeBeforeConfirm
    ? pendingOrganize?.status === 'ready'
      ? ts('voiceAssistant.updateOrganizeCard')
      : ts('voiceAssistant.organizeFromDraft')
    : ts('voiceAssistant.send')

  const organizeErrorLabel = (error: string): string => {
    switch (error) {
      case 'no_model':
        return ts('voiceAssistant.organizeNoModel')
      case 'empty':
        return ts('voiceAssistant.organizeEmpty')
      default:
        return ts('voiceAssistant.organizeFailed')
    }
  }

  return (
    <div className={styles.overlay} data-voice-assistant-overlay="">
      <div
        className={styles.panel}
        role="dialog"
        aria-modal="false"
        aria-label={ts('voiceAssistant.title')}
      >
        <div className={styles.header}>
          <div className={styles.brand}>
            <span
              className={`${styles.brandMark} ${
                dictationPhase === 'listening' ||
                listeningStatus === 'listening' ||
                listeningStatus === 'conversation'
                  ? styles.brandMarkListening
                  : ''
              }`}
              aria-hidden
            />
            <div className={styles.brandText}>
              <h2 className={styles.title}>{ts('voiceAssistant.title')}</h2>
              <p className={styles.subtitle}>
                {ts('voiceAssistant.wakeHint', { wakeWord: prefs.wakeWord })}
              </p>
            </div>
          </div>
          <div className={styles.headerActions}>
            {prefs.alwaysOnListening ? (
              <>
                <button
                  type="button"
                  className={styles.iconButton}
                  aria-label={
                    prefs.muted
                      ? ts('voiceAssistant.unmute')
                      : ts('voiceAssistant.mute')
                  }
                  onClick={() => setMuted(!prefs.muted)}
                >
                  {prefs.muted ? <MicOff size={16} aria-hidden /> : <Mic size={16} aria-hidden />}
                </button>
                <button
                  type="button"
                  className={styles.iconButton}
                  aria-label={ts('voiceAssistant.stopListening')}
                  onClick={() => stopAlwaysOnListening()}
                >
                  <Square size={14} aria-hidden />
                </button>
              </>
            ) : null}
            <button
              type="button"
              className={styles.iconButton}
              aria-label={ts('voiceAssistant.close')}
              onClick={() => closeOverlay()}
            >
              <X size={16} aria-hidden />
            </button>
          </div>
        </div>

        <div className={styles.turns} ref={turnsRef}>
          {turns.length === 0 ? (
            <p className={styles.empty}>{ts('voiceAssistant.emptyHint')}</p>
          ) : (
            turns.map((turn) => (
              <p
                key={turn.id}
                className={`${styles.turn} ${
                  turn.role === 'user'
                    ? styles.turnUser
                    : turn.role === 'system'
                      ? styles.turnSystem
                      : ''
                }`}
              >
                {turn.content}
              </p>
            ))
          )}
        </div>

        {pendingOrganize ? (
          <div className={styles.organize} data-voice-organize-card="">
            {pendingOrganize.status === 'generating' ? (
              <p className={styles.organizeText}>{ts('voiceAssistant.organizeGenerating')}</p>
            ) : pendingOrganize.status === 'error' ? (
              <p className={styles.organizeText}>{organizeErrorLabel(pendingOrganize.error)}</p>
            ) : (
              <>
                <p className={styles.organizeSummary}>{pendingOrganize.card.summary}</p>
                <ul className={styles.organizeChecklist}>
                  {pendingOrganize.card.checklist.map((item) => (
                    <li key={item}>{item}</li>
                  ))}
                </ul>
                <div className={styles.pendingActions}>
                  <Button
                    variant="primary"
                    size="sm"
                    disabled={busy}
                    onClick={() => void confirmOrganizeCard()}
                  >
                    {ts('voiceAssistant.confirmOrganize')}
                  </Button>
                  <Button
                    variant="secondary"
                    size="sm"
                    disabled={busy}
                    onClick={() => cancelOrganizeCard()}
                  >
                    {ts('voiceAssistant.cancelOrganize')}
                  </Button>
                </div>
              </>
            )}
          </div>
        ) : null}

        {cuProgress?.active ? (
          <div className={styles.pending} data-voice-cu-progress="">
            <p className={styles.pendingText}>
              {cuProgress.message
                ? ts('voiceAssistant.desktopCuProgress', { message: cuProgress.message })
                : ts('voiceAssistant.desktopCuProgressIdle')}
            </p>
          </div>
        ) : null}

        {pendingAction ? (
          <div className={styles.pending} data-voice-pending-action="">
            <p className={styles.pendingText}>
              {pendingAction.kind === 'local_app'
                ? ts('voiceAssistant.confirmLocalAppAction', {
                    app: pendingAction.action.displayName,
                  })
                : pendingAction.kind === 'desktop_cu'
                  ? ts('voiceAssistant.confirmDesktopCuAction')
                  : ts('voiceAssistant.confirmAction')}
            </p>
            <div className={styles.pendingActions}>
              <Button
                variant="primary"
                size="sm"
                disabled={busy}
                onClick={() => void confirmPendingAction()}
              >
                {ts('voiceAssistant.confirm')}
              </Button>
              <Button
                variant="secondary"
                size="sm"
                disabled={busy}
                onClick={() => cancelPendingAction()}
              >
                {ts('voiceAssistant.cancel')}
              </Button>
            </div>
          </div>
        ) : null}

        <div className={styles.composer}>
          <textarea
            ref={textareaRef}
            className={styles.input}
            value={composerDraft}
            placeholder={ts('voiceAssistant.placeholder')}
            aria-label={ts('voiceAssistant.placeholder')}
            disabled={busy}
            rows={1}
            onChange={(event) => setComposerDraft(event.target.value)}
            onKeyDown={(event) => {
              handleComposerReactKeyDown(event, {
                canSend: !busy && Boolean(composerDraft.trim()),
                stopVisible: busy,
                onSend: primaryComposerAction,
                getValue: () => useVoiceAssistantStore.getState().composerDraft,
                setValue: (next, cursor) => {
                  setComposerDraft(next)
                  requestAnimationFrame(() => {
                    const el = textareaRef.current
                    if (!el) return
                    el.selectionStart = cursor
                    el.selectionEnd = cursor
                  })
                },
                getTextarea: () => textareaRef.current,
              })
            }}
          />
          <Button
            variant="secondary"
            size="sm"
            disabled={busy || dictationPhase === 'unavailable'}
            onClick={() => finishVoiceDictationNow()}
          >
            {ts('voiceAssistant.imDone')}
          </Button>
          <ComposerSendStopButton
            stopVisible={busy}
            onStop={() => useVoiceAssistantStore.getState().cancelInFlight()}
            sendDisabled={busy || !composerDraft.trim()}
            onSend={primaryComposerAction}
            sendLabel={composerButtonLabel}
          />
        </div>

        <div className={styles.footer}>
          <span className={styles.statusChip}>
            <span className={`${styles.statusDot} ${statusDotClass}`} aria-hidden />
            {statusLabel}
          </span>
        </div>
      </div>
    </div>
  )
}
