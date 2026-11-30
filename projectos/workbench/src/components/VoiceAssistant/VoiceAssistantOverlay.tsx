import { useEffect, useRef, useState } from 'react'
import { Mic, MicOff, Square, X } from 'lucide-react'
import { useI18n } from '../../i18n'
import { useVoiceAssistantStore } from '../../state/voiceAssistantStore'
import {
  handleTopmostOverlayEscape,
  registerOverlay,
} from '../overlays/overlayStack'
import Button from '../ui/Button'
import styles from './VoiceAssistantOverlay.module.css'

export default function VoiceAssistantOverlay() {
  const { ts } = useI18n()
  const open = useVoiceAssistantStore((s) => s.overlayOpen)
  const turns = useVoiceAssistantStore((s) => s.turns)
  const pendingAction = useVoiceAssistantStore((s) => s.pendingAction)
  const busy = useVoiceAssistantStore((s) => s.busy)
  const prefs = useVoiceAssistantStore((s) => s.prefs)
  const listeningStatus = useVoiceAssistantStore((s) => s.listeningStatus)
  const closeOverlay = useVoiceAssistantStore((s) => s.closeOverlay)
  const submitUtterance = useVoiceAssistantStore((s) => s.submitUtterance)
  const confirmPendingAction = useVoiceAssistantStore((s) => s.confirmPendingAction)
  const cancelPendingAction = useVoiceAssistantStore((s) => s.cancelPendingAction)
  const setMuted = useVoiceAssistantStore((s) => s.setMuted)
  const stopAlwaysOnListening = useVoiceAssistantStore((s) => s.stopAlwaysOnListening)

  const [draft, setDraft] = useState('')
  const inputRef = useRef<HTMLInputElement>(null)
  const turnsRef = useRef<HTMLDivElement>(null)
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
    const timer = window.setTimeout(() => inputRef.current?.focus(), 0)
    return () => window.clearTimeout(timer)
  }, [open])

  useEffect(() => {
    const el = turnsRef.current
    if (!el) return
    el.scrollTop = el.scrollHeight
  }, [turns, pendingAction])

  if (!open) return null

  const statusLabel =
    listeningStatus === 'listening'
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
    listeningStatus === 'listening'
      ? styles.statusDotListening
      : listeningStatus === 'muted'
        ? styles.statusDotMuted
        : styles.statusDotOff

  const onSubmit = () => {
    const text = draft.trim()
    if (!text || busy) return
    setDraft('')
    void submitUtterance(text)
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
                listeningStatus === 'listening' || listeningStatus === 'conversation'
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

        {pendingAction ? (
          <div className={styles.pending} data-voice-pending-action="">
            <p className={styles.pendingText}>
              {pendingAction.kind === 'local_app'
                ? ts('voiceAssistant.confirmLocalAppAction', {
                    app: pendingAction.action.displayName,
                  })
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
          <input
            ref={inputRef}
            className={styles.input}
            value={draft}
            placeholder={ts('voiceAssistant.placeholder')}
            aria-label={ts('voiceAssistant.placeholder')}
            disabled={busy}
            onChange={(event) => setDraft(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === 'Enter' && !event.shiftKey) {
                event.preventDefault()
                onSubmit()
              }
            }}
          />
          <Button variant="primary" size="sm" disabled={busy || !draft.trim()} onClick={onSubmit}>
            {ts('voiceAssistant.send')}
          </Button>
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
