import { useEffect, useRef, useState } from 'react'
import {
  AudioLines,
  ChevronDown,
  Mic,
  Plus,
  Square,
  ArrowUp,
} from 'lucide-react'
import { PROMPT_TARGET_IDS, type PromptTargetId } from '@contracts/main-prompt'
import { useI18n } from '../../i18n'
import { useAutoResizeTextarea } from '../../hooks/useAutoResizeTextarea'
import { useDiagramGraphStore } from '../../state/diagramGraphStore'
import { useMainPromptStore } from '../../state/mainPromptStore'
import { useVoiceAssistantStore } from '../../state/voiceAssistantStore'
import { useWorkbenchStore, type ChatMode } from '../../state/workbenchStore'
import {
  handleComposerReactKeyDown,
  isComposerImeComposing,
} from '../ChatPanel/composer/composerKeyboard'
import { useComposePromptVoice } from '../ChatPanel/composer/useComposePromptVoice'
import { VoiceInputErrorBanner } from '../ChatPanel/VoiceInputControls'
import { useLocalWhisperStatus } from '../ChatPanel/voice/useLocalWhisperStatus'
import Chip from '../ui/Chip'
import { requestMainPromptSend, chooseMainPromptTarget } from './adapters/dispatchMainPrompt'
import { PROMPT_TARGET_LABELS, targetNeedsConfirm } from './adapters/targetCapabilities'
import { routeMainPromptLocally } from '../../../../services/main-prompt-routing'
import { finishVoiceDictationNow } from '../VoiceAssistant/useVoiceDictation'
import RuleDiffCard from '../OrganizationV2/Diff/RuleDiffCard'
import { useOrganizationV2Store } from '../OrganizationV2/state/organizationV2Store'
import MainPromptVoiceDrawer from './MainPromptVoiceDrawer'
import { syncComposerTextIntoVoiceDraft } from './unifyVoiceMainPrompt'
import styles from './MainPromptComposer.module.css'

type MenuKind = 'mode' | 'route' | null

function usePrefersReducedMotion(): boolean {
  const [reduced, setReduced] = useState(false)
  useEffect(() => {
    if (typeof window === 'undefined' || !window.matchMedia) return
    const mq = window.matchMedia('(prefers-reduced-motion: reduce)')
    const sync = () => setReduced(mq.matches)
    sync()
    mq.addEventListener?.('change', sync)
    return () => mq.removeEventListener?.('change', sync)
  }, [])
  return reduced
}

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

  const overlayOpen = useVoiceAssistantStore((s) => s.overlayOpen)
  const dictationPhase = useVoiceAssistantStore((s) => s.dictationPhase)
  const listeningStatus = useVoiceAssistantStore((s) => s.listeningStatus)
  const voiceBusy = useVoiceAssistantStore((s) => s.busy)
  const prefs = useVoiceAssistantStore((s) => s.prefs)
  const pendingOrganize = useVoiceAssistantStore((s) => s.pendingOrganize)
  const invokeOverlay = useVoiceAssistantStore((s) => s.invokeOverlay)
  const closeOverlay = useVoiceAssistantStore((s) => s.closeOverlay)
  const sendComposerDraft = useVoiceAssistantStore((s) => s.sendComposerDraft)
  const regenerateOrganizeCard = useVoiceAssistantStore((s) => s.regenerateOrganizeCard)
  const cancelInFlight = useVoiceAssistantStore((s) => s.cancelInFlight)

  const shellRef = useRef<HTMLDivElement>(null)
  const textareaRef = useAutoResizeTextarea(text, 188)
  const [menu, setMenu] = useState<MenuKind>(null)
  const reduceMotion = usePrefersReducedMotion()
  const whisperStatus = useLocalWhisperStatus()
  const ruleDiffPreview = useOrganizationV2Store((s) => s.ruleDiffPreview)

  const composeVoice = useComposePromptVoice({
    locale,
    disabled: submitStatus === 'submitting' || overlayOpen,
    getText: () => useMainPromptStore.getState().text,
    setText: (next) => {
      setText(next)
      syncComposerTextIntoVoiceDraft(next)
    },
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

  useEffect(() => {
    if (!open) setMenu(null)
  }, [open])

  useEffect(() => {
    if (!menu) return
    const onDown = (event: MouseEvent) => {
      const target = event.target
      if (!(target instanceof Element)) return
      if (target.closest(`.${styles.menuWrap}`)) return
      setMenu(null)
    }
    document.addEventListener('mousedown', onDown)
    return () => document.removeEventListener('mousedown', onDown)
  }, [menu])

  if (!open || !snapshot || !presentation) return null

  const sending = submitStatus === 'submitting'
  const stopVisible =
    voiceBusy ||
    (presentation.capability === 'diagram-generate' && diagramBusy) ||
    ((presentation.capability === 'chat' ||
      presentation.capability === 'node-prompt' ||
      presentation.capability === 'fallback-chat') &&
      flowStatus === 'running')
  const canSend = Boolean(text.trim()) && !sending && !stopVisible && !voiceBusy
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

  const dictating =
    overlayOpen &&
    (dictationPhase === 'listening' ||
      dictationPhase === 'starting' ||
      dictationPhase === 'unavailable')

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
                      : null

  const statusDotClass =
    dictationPhase === 'listening' || listeningStatus === 'listening'
      ? styles.statusDotListening
      : listeningStatus === 'muted'
        ? styles.statusDotMuted
        : styles.statusDotOff

  const showVoiceStatus =
    overlayOpen ||
    listeningStatus === 'listening' ||
    listeningStatus === 'preparing' ||
    listeningStatus === 'conversation'

  const voiceSendLabel = prefs.organizeBeforeConfirm
    ? pendingOrganize?.status === 'ready'
      ? ts('voiceAssistant.updateOrganizeCard')
      : ts('voiceAssistant.organizeFromDraft')
    : ts('voiceAssistant.send')

  const applyText = (next: string) => {
    setText(next)
    syncComposerTextIntoVoiceDraft(next)
    composeVoice.syncBaseFromExternalText(next)
  }

  const insertContextTrigger = () => {
    const el = textareaRef.current
    const current = useMainPromptStore.getState().text
    if (!el) {
      applyText(`${current}@`)
      return
    }
    const start = el.selectionStart ?? current.length
    const end = el.selectionEnd ?? current.length
    const next = `${current.slice(0, start)}@${current.slice(end)}`
    applyText(next)
    requestAnimationFrame(() => {
      const cursor = start + 1
      el.focus()
      el.selectionStart = cursor
      el.selectionEnd = cursor
    })
  }

  const send = async () => {
    if (!canSend && routePhase !== 'awaiting_confirm') return
    if (routePhase === 'awaiting_choice') return
    if (composeVoice.voice.isRecording || composeVoice.voice.isTranscribing) {
      composeVoice.stopVoice()
    }
    if (overlayOpen) {
      if (prefs.organizeBeforeConfirm && pendingOrganize?.status === 'ready') {
        void regenerateOrganizeCard()
        return
      }
      // Keep voice draft aligned, then submit through the VA path.
      useVoiceAssistantStore.getState().setComposerDraft(useMainPromptStore.getState().text)
      void sendComposerDraft()
      return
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

  const onStop = () => {
    if (voiceBusy) {
      cancelInFlight()
      return
    }
    if (presentation.capability === 'diagram-generate') {
      useDiagramGraphStore.getState().cancelGenerate()
      return
    }
    void stopAgentRun()
  }

  const toggleVoiceAssistant = () => {
    if (overlayOpen) {
      closeOverlay()
      return
    }
    invokeOverlay('shortcut')
  }

  const modeLabel =
    chatMode === 'deeptalk'
      ? ts('chat.deeptalkMode')
      : chatMode === 'debug'
        ? ts('chat.debugMode')
        : ts('chat.changeMode')

  const routeLabel = lockedTarget
    ? PROMPT_TARGET_LABELS[lockedTarget][lang]
    : ts('mainPrompt.routeAuto')

  return (
    <>
      <button
        type="button"
        className={styles.scrim}
        aria-label={ts('mainPrompt.dismissScrim')}
        onClick={() => close()}
      />
      <div className={styles.anchor} data-main-prompt="">
        {!reduceMotion ? <div className={styles.featherHalo} aria-hidden /> : null}
        <div ref={shellRef} className={styles.stack}>
          <div
            className={styles.tray}
            role="dialog"
            aria-label={ts('mainPrompt.ariaLabel')}
          >
            <MainPromptVoiceDrawer />
            {ruleDiffPreview &&
            (presentation.targetId === 'organization_v2' ||
              snapshot.surfaceId === 'organization') ? (
              <div className={styles.upperDrawer} data-main-prompt-rule-diff-drawer="">
                <RuleDiffCard
                  embedded
                  onLaunched={() => {
                    close({ saveDraft: false })
                  }}
                />
              </div>
            ) : null}

            <div className={styles.innerCard}>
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
                  disabled={voiceBusy}
                  onChange={(event) => {
                    applyText(event.target.value)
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
                    if (event.key === 'Escape' && dictating) {
                      event.preventDefault()
                      finishVoiceDictationNow()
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
                      setValue: (next) => applyText(next),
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

              <div className={styles.innerFooter}>
                <div className={styles.leftCluster}>
                  <button
                    type="button"
                    className={styles.iconBtn}
                    aria-label={ts('mainPrompt.addContext')}
                    title={ts('mainPrompt.addContext')}
                    onClick={insertContextTrigger}
                  >
                    <Plus size={16} strokeWidth={1.75} aria-hidden />
                  </button>

                  {showChatMode ? (
                    <div className={styles.menuWrap}>
                      <button
                        type="button"
                        className={styles.modeChip}
                        aria-label={ts('mainPrompt.chatMode')}
                        aria-expanded={menu === 'mode'}
                        aria-haspopup="listbox"
                        onClick={() => setMenu((m) => (m === 'mode' ? null : 'mode'))}
                      >
                        <span className={styles.modeChipLabel}>{modeLabel}</span>
                        <ChevronDown size={12} aria-hidden />
                      </button>
                      {menu === 'mode' ? (
                        <div className={styles.menu} role="listbox">
                          {(
                            [
                              ['change', ts('chat.changeMode')],
                              ['deeptalk', ts('chat.deeptalkMode')],
                              ['debug', ts('chat.debugMode')],
                            ] as const
                          ).map(([value, label]) => (
                            <button
                              key={value}
                              type="button"
                              role="option"
                              aria-selected={chatMode === value}
                              className={`${styles.menuItem}${
                                chatMode === value ? ` ${styles.menuItemActive}` : ''
                              }`}
                              onClick={() => {
                                void setChatMode(value as ChatMode)
                                setMenu(null)
                              }}
                            >
                              {label}
                            </button>
                          ))}
                        </div>
                      ) : null}
                    </div>
                  ) : null}

                  {showDiagramRefine ? (
                    <Chip
                      active={Boolean(currentArtifactId) && !createAsNew}
                      onClick={() =>
                        setCreateAsNew(!(Boolean(currentArtifactId) && !createAsNew))
                      }
                    >
                      {ts('mainPrompt.refineDiagram')}
                    </Chip>
                  ) : null}
                </div>

                <div className={styles.rightCluster}>
                  {dictating ? (
                    <button
                      type="button"
                      className={styles.imDoneBtn}
                      disabled={voiceBusy || dictationPhase === 'unavailable'}
                      onClick={() => finishVoiceDictationNow()}
                    >
                      {ts('voiceAssistant.imDone')}
                    </button>
                  ) : (
                    <button
                      type="button"
                      className={`${styles.iconBtn}${
                        composeVoice.voice.isRecording || composeVoice.voice.isTranscribing
                          ? ` ${styles.iconBtnActive}`
                          : ''
                      }`}
                      aria-label={
                        composeVoice.voice.isRecording || composeVoice.voice.isTranscribing
                          ? composeVoice.dockProps.labels.stop
                          : composeVoice.dockProps.labels.start
                      }
                      aria-pressed={
                        composeVoice.voice.isRecording || composeVoice.voice.isTranscribing
                      }
                      disabled={
                        composeVoice.dockProps.micDisabled ||
                        !composeVoice.dockProps.isSupported ||
                        composeVoice.voice.isTranscribing
                      }
                      onClick={() => composeVoice.dockProps.onMicToggle()}
                    >
                      <Mic size={16} aria-hidden />
                    </button>
                  )}

                  <button
                    type="button"
                    className={`${styles.iconBtn}${overlayOpen ? ` ${styles.iconBtnActive}` : ''}`}
                    aria-label={ts('mainPrompt.voiceAssistantToggle')}
                    aria-pressed={overlayOpen}
                    title={ts('mainPrompt.voiceAssistantToggle')}
                    onClick={toggleVoiceAssistant}
                  >
                    <AudioLines size={16} aria-hidden />
                  </button>

                  {stopVisible ? (
                    <button
                      type="button"
                      className={`${styles.sendPill} ${styles.stopPill}`}
                      aria-label={ts('chat.stop')}
                      title={ts('chat.stop')}
                      onClick={onStop}
                    >
                      <span className={styles.sendPillMain}>
                        <Square size={12} fill="currentColor" aria-hidden />
                      </span>
                    </button>
                  ) : (
                    <button
                      type="button"
                      className={styles.sendPill}
                      disabled={!canSend && routePhase !== 'awaiting_confirm'}
                      aria-label={overlayOpen ? voiceSendLabel : ts('common.send')}
                      title={overlayOpen ? voiceSendLabel : ts('common.send')}
                      onClick={() => {
                        void send()
                      }}
                    >
                      <span className={styles.sendPillMain}>
                        <ArrowUp size={16} strokeWidth={1.75} aria-hidden />
                      </span>
                      <span className={styles.sendPillDivider} aria-hidden />
                      <span className={styles.sendPillChevron} aria-hidden>
                        <ChevronDown size={12} />
                      </span>
                    </button>
                  )}
                </div>
              </div>
            </div>

            <div className={styles.trayStrip}>
              <div className={styles.trayLeft}>
                <span className={styles.surfaceBadge}>{presentation.title}</span>
                {snapshot.refs.slice(0, 2).map((ref) => (
                  <span key={`${ref.kind}:${ref.id}`} className={styles.refChip}>
                    {ref.label}
                  </span>
                ))}
              </div>
              <div className={styles.trayRight}>
                {showVoiceStatus && statusLabel ? (
                  <span className={styles.statusPill}>
                    <span className={`${styles.statusDot} ${statusDotClass}`} aria-hidden />
                    {statusLabel}
                  </span>
                ) : null}
                <div className={styles.menuWrap}>
                  <button
                    type="button"
                    className={styles.routeChip}
                    aria-label={ts('mainPrompt.lockTarget')}
                    aria-expanded={menu === 'route'}
                    aria-haspopup="listbox"
                    onClick={() => setMenu((m) => (m === 'route' ? null : 'route'))}
                  >
                    <span className={styles.routeChipLabel}>{routeLabel}</span>
                    <ChevronDown size={12} aria-hidden />
                  </button>
                  {menu === 'route' ? (
                    <div className={`${styles.menu} ${styles.menuRight}`} role="listbox">
                      <button
                        type="button"
                        role="option"
                        aria-selected={!lockedTarget}
                        className={`${styles.menuItem}${
                          !lockedTarget ? ` ${styles.menuItemActive}` : ''
                        }`}
                        onClick={() => {
                          setLockedTarget(null)
                          setMenu(null)
                        }}
                      >
                        {ts('mainPrompt.routeAuto')}
                      </button>
                      {PROMPT_TARGET_IDS.filter((id) => id !== 'welcome').map((id) => (
                        <button
                          key={id}
                          type="button"
                          role="option"
                          aria-selected={lockedTarget === id}
                          className={`${styles.menuItem}${
                            lockedTarget === id ? ` ${styles.menuItemActive}` : ''
                          }`}
                          onClick={() => {
                            setLockedTarget(id as PromptTargetId)
                            setMenu(null)
                          }}
                        >
                          {PROMPT_TARGET_LABELS[id][lang]}
                        </button>
                      ))}
                    </div>
                  ) : null}
                </div>
              </div>
            </div>
          </div>
        </div>
      </div>
    </>
  )
}
