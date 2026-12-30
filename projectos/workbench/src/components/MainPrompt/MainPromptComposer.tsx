import { useEffect, useRef } from 'react'
import { PROMPT_TARGET_IDS, type PromptTargetId } from '@contracts/main-prompt'
import { useI18n } from '../../i18n'
import { useAutoResizeTextarea } from '../../hooks/useAutoResizeTextarea'
import { useDiagramGraphStore } from '../../state/diagramGraphStore'
import { useMainPromptStore } from '../../state/mainPromptStore'
import { useWorkbenchStore, type ChatMode } from '../../state/workbenchStore'
import ComposerSendStopButton from '../ChatPanel/composer/ComposerSendStopButton'
import {
  handleComposerReactKeyDown,
  isComposerImeComposing,
} from '../ChatPanel/composer/composerKeyboard'
import { useComposePromptVoice } from '../ChatPanel/composer/useComposePromptVoice'
import {
  VoiceInputDock,
  VoiceInputErrorBanner,
} from '../ChatPanel/VoiceInputControls'
import Chip from '../ui/Chip'
import { requestMainPromptSend, chooseMainPromptTarget } from './adapters/dispatchMainPrompt'
import { PROMPT_TARGET_LABELS, targetNeedsConfirm } from './adapters/targetCapabilities'
import { routeMainPromptLocally } from '../../../../services/main-prompt-routing'
import styles from './MainPromptComposer.module.css'

export default function MainPromptComposer() {
  const { ts, locale } = useI18n()
  const open = useMainPromptStore((s) => s.open)
  const text = useMainPromptStore((s) => s.text)
  const snapshot = useMainPromptStore((s) => s.snapshot)
  const presentation = useMainPromptStore((s) => s.presentation)
  const submitStatus = useMainPromptStore((s) => s.submitStatus)
  const error = useMainPromptStore((s) => s.error)
  const previewDecision = useMainPromptStore((s) => s.previewDecision)
  const routePhase = useMainPromptStore((s) => s.routePhase)
  const lockedTarget = useMainPromptStore((s) => s.lockedTarget)
  const setText = useMainPromptStore((s) => s.setText)
  const close = useMainPromptStore((s) => s.close)
  const setSubmitStatus = useMainPromptStore((s) => s.setSubmitStatus)
  const setLockedTarget = useMainPromptStore((s) => s.setLockedTarget)
  const setPreviewDecision = useMainPromptStore((s) => s.setPreviewDecision)
  const cancelRoute = useMainPromptStore((s) => s.cancelRoute)
  const chatMode = useWorkbenchStore((s) => s.chatMode)
  const setChatMode = useWorkbenchStore((s) => s.setChatMode)
  const currentArtifactId = useDiagramGraphStore((s) => s.currentArtifactId)
  const createAsNew = useDiagramGraphStore((s) => s.createAsNew)
  const setCreateAsNew = useDiagramGraphStore((s) => s.setCreateAsNew)
  const diagramBusy = useDiagramGraphStore((s) => s.busy)
  const flowStatus = useWorkbenchStore((s) => s.flowStatus)
  const stopAgentRun = useWorkbenchStore((s) => s.stopAgentRun)
  const shellRef = useRef<HTMLDivElement>(null)
  const textareaRef = useAutoResizeTextarea(text, 188)

  const composeVoice = useComposePromptVoice({
    locale,
    disabled: submitStatus === 'submitting',
    getText: () => useMainPromptStore.getState().text,
    setText,
  })

  useEffect(() => {
    if (!open) return
    const frame = requestAnimationFrame(() => textareaRef.current?.focus())
    return () => cancelAnimationFrame(frame)
  }, [open, textareaRef])

  useEffect(() => {
    if (!open || !snapshot || !presentation || !text.trim()) {
      if (open && !text.trim()) setPreviewDecision(null)
      return
    }
    const decision = routeMainPromptLocally({
      text,
      currentTarget: presentation.targetId,
      currentSurface: snapshot.surfaceId,
      lockedTarget,
      refs: snapshot.refs.map((ref) => ({ id: ref.id, kind: ref.kind, label: ref.label })),
    })
    setPreviewDecision(decision)
  }, [lockedTarget, open, presentation, setPreviewDecision, snapshot, text])

  if (!open || !snapshot || !presentation) return null

  const sending = submitStatus === 'submitting'
  const stopVisible =
    (presentation.capability === 'diagram-generate' && diagramBusy) ||
    ((presentation.capability === 'chat' ||
      presentation.capability === 'node-prompt' ||
      presentation.capability === 'fallback-chat') &&
      flowStatus === 'running')
  const canSend = Boolean(text.trim()) && !sending && !stopVisible
  const showChatMode =
    presentation.capability === 'chat' ||
    presentation.capability === 'node-prompt' ||
    presentation.capability === 'fallback-chat'
  const showDiagramRefine = presentation.capability === 'diagram-generate'
  const lang = locale === 'zh' ? 'zh' : 'en'
  const previewTarget = previewDecision?.target
  const showRouteHint =
    Boolean(previewDecision) &&
    (previewDecision?.disposition !== 'auto' ||
      targetNeedsConfirm(
        presentation.targetId,
        previewDecision.target,
        previewDecision.navigateOnly,
      ))

  const send = async () => {
    if (!canSend && routePhase !== 'awaiting_confirm') return
    if (routePhase === 'awaiting_choice') return
    if (composeVoice.voice.isRecording || composeVoice.voice.isTranscribing) {
      composeVoice.stopVoice()
    }
    const result = await requestMainPromptSend(text, snapshot)
    if (!result.ok && result.error && result.error !== 'cancelled') {
      const message =
        result.error === 'no-project'
          ? ts('mainPrompt.needProject')
          : result.error === 'busy'
            ? ts('mainPrompt.busy')
            : result.error === 'empty'
              ? ts('mainPrompt.empty')
              : result.error === 'sample'
                ? ts('mainPrompt.sampleMode')
                : result.error === 'reminder-not-ready'
                  ? ts('mainPrompt.busy')
                  : result.error || ts('mainPrompt.sendFailed')
      setSubmitStatus('failed', message)
    }
  }

  return (
    <div className={styles.anchor} data-main-prompt="">
      <div
        ref={shellRef}
        className={styles.shell}
        role="dialog"
        aria-label={ts('mainPrompt.ariaLabel')}
      >
        <div className={styles.header}>
          <span className={styles.surfaceChip}>{presentation.title}</span>
          {snapshot.refs.slice(0, 2).map((ref) => (
            <span key={`${ref.kind}:${ref.id}`} className={styles.refChip}>
              {ref.label}
            </span>
          ))}
          <select
            className={styles.modeSelect}
            value={lockedTarget ?? ''}
            aria-label={ts('mainPrompt.lockTarget')}
            onChange={(event) => {
              const value = event.target.value as PromptTargetId | ''
              setLockedTarget(value || null)
            }}
          >
            <option value="">{ts('mainPrompt.routeAuto')}</option>
            {PROMPT_TARGET_IDS.filter((id) => id !== 'welcome').map((id) => (
              <option key={id} value={id}>
                {PROMPT_TARGET_LABELS[id][lang]}
              </option>
            ))}
          </select>
        </div>
        {composeVoice.voice.state.error ? (
          <VoiceInputErrorBanner
            errorKey={composeVoice.voice.state.error}
            onDismiss={composeVoice.voice.dismissError}
            labels={composeVoice.voiceLabels}
          />
        ) : null}
        <div className={styles.body}>
          <textarea
            ref={textareaRef}
            className={styles.input}
            value={text}
            rows={1}
            placeholder={presentation.placeholder}
            aria-label={ts('mainPrompt.inputLabel')}
            onChange={(event) => {
              setText(event.target.value)
              composeVoice.syncBaseFromExternalText(event.target.value)
            }}
            onKeyDown={(event) => {
              if (event.key === 'Escape' && isComposerImeComposing(event)) return
              if (
                event.key === 'Escape' &&
                (composeVoice.voice.isRecording || composeVoice.voice.isTranscribing)
              ) {
                event.preventDefault()
                composeVoice.cancelVoice()
                return
              }
              if (event.key === 'Escape') {
                event.preventDefault()
                close()
                return
              }
              handleComposerReactKeyDown(event, {
                canSend: canSend || routePhase === 'awaiting_confirm',
                stopVisible,
                onSend: () => {
                  void send()
                },
                getValue: () => useMainPromptStore.getState().text,
                setValue: (next) => setText(next),
                getTextarea: () => textareaRef.current,
              })
            }}
          />
        </div>
        {showRouteHint && previewDecision ? (
          <div className={styles.routeHint} aria-live="polite">
            {previewDecision.disposition === 'choose' || routePhase === 'awaiting_choice' ? (
              <div className={styles.choiceRow}>
                <span>{ts('mainPrompt.chooseTarget')}</span>
                {(previewDecision.alternatives.length
                  ? previewDecision.alternatives
                  : [
                      {
                        target: previewDecision.target,
                        action: previewDecision.action,
                        label: PROMPT_TARGET_LABELS[previewDecision.target][lang],
                      },
                    ]
                ).map((item) => (
                  <button
                    key={item.target}
                    type="button"
                    className={styles.choiceButton}
                    onClick={() => chooseMainPromptTarget(item.target)}
                  >
                    {PROMPT_TARGET_LABELS[item.target][lang]}
                  </button>
                ))}
              </div>
            ) : routePhase === 'awaiting_confirm' && previewTarget ? (
              <div className={styles.choiceRow}>
                <span>
                  {ts('mainPrompt.confirmJump', {
                    target: PROMPT_TARGET_LABELS[previewTarget][lang],
                  })}
                </span>
                <button
                  type="button"
                  className={styles.choiceButton}
                  onClick={() => {
                    void send()
                  }}
                >
                  {ts('mainPrompt.confirmAction')}
                </button>
                <button
                  type="button"
                  className={styles.choiceButton}
                  onClick={() => cancelRoute()}
                >
                  {ts('mainPrompt.stayHere')}
                </button>
              </div>
            ) : previewTarget ? (
              <span>
                {ts('mainPrompt.willRouteTo', {
                  target: PROMPT_TARGET_LABELS[previewTarget][lang],
                })}
              </span>
            ) : null}
          </div>
        ) : null}
        {error ? <div className={styles.error}>{error}</div> : null}
        {!snapshot.projectId ? (
          <div className={styles.hint}>{ts('mainPrompt.needProject')}</div>
        ) : (
          <div className={styles.hint}>{ts('mainPrompt.phaseHint')}</div>
        )}
        <div className={styles.footer}>
          <div className={styles.leftCluster}>
            {showChatMode ? (
              <select
                className={styles.modeSelect}
                value={chatMode}
                aria-label={ts('mainPrompt.chatMode')}
                onChange={(event) => void setChatMode(event.target.value as ChatMode)}
              >
                <option value="change">{ts('chat.changeMode')}</option>
                <option value="deeptalk">{ts('chat.deeptalkMode')}</option>
                <option value="debug">{ts('chat.debugMode')}</option>
              </select>
            ) : null}
            {showDiagramRefine ? (
              <Chip
                active={Boolean(currentArtifactId) && !createAsNew}
                onClick={() => setCreateAsNew(!(Boolean(currentArtifactId) && !createAsNew))}
              >
                {ts('mainPrompt.refineDiagram')}
              </Chip>
            ) : null}
          </div>
          <div className={styles.rightCluster}>
            <VoiceInputDock {...composeVoice.dockProps} inline />
            <ComposerSendStopButton
              stopVisible={stopVisible}
              sendDisabled={!canSend && routePhase !== 'awaiting_confirm'}
              onSend={() => {
                void send()
              }}
              onStop={() => {
                if (presentation.capability === 'diagram-generate') {
                  useDiagramGraphStore.getState().cancelGenerate()
                  return
                }
                void stopAgentRun()
              }}
            />
          </div>
        </div>
      </div>
    </div>
  )
}
