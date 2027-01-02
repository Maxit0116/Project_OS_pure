import { useEffect, useRef } from 'react'
import { useI18n } from '../../i18n'
import { useVoiceAssistantStore } from '../../state/voiceAssistantStore'
import Button from '../ui/Button'
import styles from './MainPromptComposer.module.css'

/**
 * On-demand upper drawer for the stacked composer — Voice Assistant turns,
 * organize checklist, desktop CU progress, and pending action confirms.
 * Hidden while the user is only typing a normal text prompt.
 */
export default function MainPromptVoiceDrawer() {
  const { ts } = useI18n()
  const overlayOpen = useVoiceAssistantStore((s) => s.overlayOpen)
  const turns = useVoiceAssistantStore((s) => s.turns)
  const pendingAction = useVoiceAssistantStore((s) => s.pendingAction)
  const pendingOrganize = useVoiceAssistantStore((s) => s.pendingOrganize)
  const busy = useVoiceAssistantStore((s) => s.busy)
  const cuProgress = useVoiceAssistantStore((s) => s.cuProgress)
  const confirmPendingAction = useVoiceAssistantStore((s) => s.confirmPendingAction)
  const cancelPendingAction = useVoiceAssistantStore((s) => s.cancelPendingAction)
  const confirmOrganizeCard = useVoiceAssistantStore((s) => s.confirmOrganizeCard)
  const cancelOrganizeCard = useVoiceAssistantStore((s) => s.cancelOrganizeCard)

  const turnsRef = useRef<HTMLDivElement>(null)

  const hasContent =
    overlayOpen &&
    (turns.length > 0 ||
      Boolean(pendingOrganize) ||
      Boolean(cuProgress?.active) ||
      Boolean(pendingAction))

  useEffect(() => {
    const el = turnsRef.current
    if (!el) return
    el.scrollTop = el.scrollHeight
  }, [turns, pendingAction, pendingOrganize, cuProgress])

  if (!hasContent) return null

  const recentTurns = turns.slice(-2)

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
    <div className={styles.upperDrawer} data-main-prompt-voice-drawer="">
      {recentTurns.length > 0 ? (
        <div className={styles.turns} ref={turnsRef}>
          {recentTurns.map((turn) => (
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
          ))}
        </div>
      ) : null}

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
    </div>
  )
}
