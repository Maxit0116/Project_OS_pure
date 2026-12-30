import { useEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react'
import type { DiagramVisualTypeHint } from '@contracts/index'
import { ChevronUp, Pencil, Shapes } from 'lucide-react'
import { useAutoResizeTextarea } from '../../hooks/useAutoResizeTextarea'
import { useI18n } from '../../i18n'
import { useDiagramGraphStore } from '../../state/diagramGraphStore'
import { looksLikeNewDiagramRequest } from '../../../../services/diagram-graph/diagram-prompt-intent'
import { useWireframePackStore } from '../../state/wireframePackStore'
import ComposerSendStopButton from '../ChatPanel/composer/ComposerSendStopButton'
import { handleComposerReactKeyDown } from '../ChatPanel/composer/composerKeyboard'
import { useComposePromptVoice } from '../ChatPanel/composer/useComposePromptVoice'
import {
  VoiceInputDock,
  VoiceInputErrorBanner,
} from '../ChatPanel/VoiceInputControls'
import {
  WireframeActionsSheet,
  WireframeGapsSheet,
} from '../WireframePack/WireframeComposerSheets'
import AgentActivityIndicator from '../ui/AgentActivityIndicator'
import Button from '../ui/Button'
import Chip from '../ui/Chip'
import styles from './DiagramGoalComposer.module.css'

const TYPE_HINTS: DiagramVisualTypeHint[] = [
  'auto',
  'architecture',
  'sequence',
  'flowchart',
  'data-flow',
  'state',
  'ui-wireframe',
]

export default function DiagramGoalComposer() {
  const { ts, locale } = useI18n()
  const composerDraft = useDiagramGraphStore((s) => s.composerDraft)
  const typeHint = useDiagramGraphStore((s) => s.typeHint)
  const refineMode = useDiagramGraphStore((s) => s.refineMode)
  const createAsNew = useDiagramGraphStore((s) => s.createAsNew)
  const refineLineage = useDiagramGraphStore((s) => s.refineLineage)
  const surfaceMode = useDiagramGraphStore((s) => s.surfaceMode)
  const composerSheet = useDiagramGraphStore((s) => s.composerSheet)
  const busy = useDiagramGraphStore((s) => s.busy)
  const ensuring = useDiagramGraphStore((s) => s.ensuring)
  const error = useDiagramGraphStore((s) => s.error)
  const artifacts = useDiagramGraphStore((s) => s.artifacts)
  const currentArtifactId = useDiagramGraphStore((s) => s.currentArtifactId)
  const setComposerDraft = useDiagramGraphStore((s) => s.setComposerDraft)
  const setTypeHint = useDiagramGraphStore((s) => s.setTypeHint)
  const setCreateAsNew = useDiagramGraphStore((s) => s.setCreateAsNew)
  const toggleComposerSheet = useDiagramGraphStore((s) => s.toggleComposerSheet)
  const generate = useDiagramGraphStore((s) => s.generate)
  const cancelGenerate = useDiagramGraphStore((s) => s.cancelGenerate)
  const requestRegenerate = useDiagramGraphStore((s) => s.requestRegenerate)
  const textareaRef = useAutoResizeTextarea(composerDraft, 200)
  const [typeMenuOpen, setTypeMenuOpen] = useState(false)
  const typeMenuRef = useRef<HTMLDivElement>(null)

  const wireframePack = useWireframePackStore((s) => s.currentPack)
  const wireframeGaps = useWireframePackStore((s) => s.gaps)
  const wireframeBusy = useWireframePackStore((s) => s.busy)

  const current = artifacts.find((item) => item.id === currentArtifactId) ?? null
  const defaultRefineCurrent =
    Boolean(currentArtifactId) &&
    !createAsNew &&
    !looksLikeNewDiagramRequest(composerDraft)
  const currentLineage = currentArtifactId ? refineLineage[currentArtifactId] : undefined
  const activityOpen = composerSheet === 'activity'
  const detailsOpen = composerSheet === 'details'
  const gapsOpen = composerSheet === 'gaps'
  const actionsOpen = composerSheet === 'actions'
  const working = busy || ensuring || (surfaceMode === 'wireframe' && wireframeBusy)
  const wireframeMode = surfaceMode === 'wireframe' || typeHint === 'ui-wireframe'
  const canSend = !working && Boolean(composerDraft.trim())
  const stopVisible = busy
  const openGapCount = useMemo(
    () =>
      wireframeGaps.filter((gap) => gap.status === 'open' || gap.status === 'fixing').length,
    [wireframeGaps],
  )

  const composeVoice = useComposePromptVoice({
    locale,
    disabled: ensuring,
    getText: () => useDiagramGraphStore.getState().composerDraft,
    setText: setComposerDraft,
    onSubmit: () => {
      const state = useDiagramGraphStore.getState()
      if (state.busy || state.ensuring || !state.composerDraft.trim()) return
      void state.generate('overlay')
    },
  })

  useEffect(() => {
    if (!typeMenuOpen) return
    const onPointerDown = (event: MouseEvent) => {
      if (!typeMenuRef.current?.contains(event.target as Node)) {
        setTypeMenuOpen(false)
      }
    }
    window.document.addEventListener('mousedown', onPointerDown)
    return () => window.document.removeEventListener('mousedown', onPointerDown)
  }, [typeMenuOpen])

  const onSend = () => {
    if (!canSend) return
    if (composeVoice.voice.isRecording || composeVoice.voice.isTranscribing) {
      composeVoice.stopVoice()
    }
    void generate('overlay')
  }

  const onKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (
      event.key === 'Escape' &&
      (composeVoice.voice.isRecording || composeVoice.voice.isTranscribing)
    ) {
      event.preventDefault()
      composeVoice.cancelVoice()
      return
    }
    if ((event.metaKey || event.ctrlKey) && event.shiftKey && event.code === 'Space') {
      event.preventDefault()
      composeVoice.dockProps.onMicToggle()
      return
    }
    handleComposerReactKeyDown(event, {
      canSend,
      stopVisible,
      onSend,
      getValue: () => useDiagramGraphStore.getState().composerDraft,
      setValue: (next, cursor) => {
        setComposerDraft(next)
        composeVoice.syncBaseFromExternalText(next)
        requestAnimationFrame(() => {
          const el = textareaRef.current
          if (!el) return
          el.selectionStart = cursor
          el.selectionEnd = cursor
        })
      },
      getTextarea: () => textareaRef.current,
    })
  }

  return (
    <div className={styles.composer} data-diagram-goal-composer="">
      <div className={styles.composerDock}>
        <div
          className={styles.bookmarkTabs}
          role="tablist"
          aria-label={ts('chat.diagramGraph.composerSheets')}
        >
          <button
            type="button"
            role="tab"
            aria-selected={activityOpen}
            className={`${styles.bookmarkTab} ${activityOpen ? styles.bookmarkTabActive : ''} ${
              working ? styles.bookmarkTabBusy : ''
            }`}
            onClick={() => toggleComposerSheet('activity')}
          >
            <ChevronUp
              size={12}
              aria-hidden
              className={activityOpen ? styles.bookmarkChevronOpen : undefined}
            />
            {ts('chat.diagramGraph.activitySheet')}
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={detailsOpen}
            className={`${styles.bookmarkTab} ${detailsOpen ? styles.bookmarkTabActive : ''}`}
            onClick={() => toggleComposerSheet('details')}
          >
            <ChevronUp
              size={12}
              aria-hidden
              className={detailsOpen ? styles.bookmarkChevronOpen : undefined}
            />
            {ts('chat.diagramGraph.detailsSheet')}
          </button>
          {wireframeMode ? (
            <>
              <button
                type="button"
                role="tab"
                aria-selected={gapsOpen}
                className={`${styles.bookmarkTab} ${gapsOpen ? styles.bookmarkTabActive : ''} ${
                  openGapCount > 0 ? styles.bookmarkTabBusy : ''
                }`}
                onClick={() => toggleComposerSheet('gaps')}
              >
                <ChevronUp
                  size={12}
                  aria-hidden
                  className={gapsOpen ? styles.bookmarkChevronOpen : undefined}
                />
                {ts('chat.wireframePack.gapsSheet')}
                {openGapCount > 0 ? (
                  <span className={styles.bookmarkBadge}>{openGapCount}</span>
                ) : null}
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={actionsOpen}
                className={`${styles.bookmarkTab} ${actionsOpen ? styles.bookmarkTabActive : ''}`}
                onClick={() => toggleComposerSheet('actions')}
              >
                <ChevronUp
                  size={12}
                  aria-hidden
                  className={actionsOpen ? styles.bookmarkChevronOpen : undefined}
                />
                {ts('chat.wireframePack.actionsSheet')}
              </button>
            </>
          ) : null}
        </div>

        <div className={styles.dockBody}>
          {activityOpen ? (
            <div className={styles.sheetPanel} role="tabpanel" data-diagram-sheet="activity">
              {working || error ? (
                <div className={styles.flowCurrent}>
                  <AgentActivityIndicator
                    state={working ? 'working' : 'composing'}
                    label={
                      ensuring
                        ? ts('chat.diagramGraph.statusInstalling')
                        : busy || wireframeBusy
                          ? ts('chat.diagramGraph.generating')
                          : (error ?? ts('chat.diagramGraph.authoringIdle'))
                    }
                  />
                </div>
              ) : (
                <p className={styles.contextEmpty}>{ts('chat.diagramGraph.authoringIdle')}</p>
              )}
            </div>
          ) : null}

          {detailsOpen ? (
            <div className={styles.sheetPanel} role="tabpanel" data-diagram-sheet="details">
              {wireframeMode ? (
                !wireframePack ? (
                  <p className={styles.contextEmpty}>{ts('chat.wireframePack.detailsEmpty')}</p>
                ) : (
                  <div className={styles.contextBlock}>
                    <h3 className={styles.contextTitle}>{wireframePack.title}</h3>
                    <p className={styles.contextMeta}>
                      {wireframePack.status}
                      {wireframePack.version > 0 ? ` · v${wireframePack.version}` : ''} ·{' '}
                      {wireframePack.screens.length} {ts('chat.wireframePack.screens')}
                    </p>
                    <p className={styles.contextSection}>
                      <strong>{ts('chat.diagramGraph.detailsPrompt')}</strong>:{' '}
                      {wireframePack.prompt}
                    </p>
                  </div>
                )
              ) : !current ? (
                <p className={styles.contextEmpty}>{ts('chat.diagramGraph.detailsEmpty')}</p>
              ) : (
                <div className={styles.contextBlock}>
                  <h3 className={styles.contextTitle}>{current.title}</h3>
                  <p className={styles.contextMeta}>{current.visualType}</p>
                  {currentLineage ? (
                    <p className={styles.contextSection} data-diagram-refined-from="">
                      <strong>{ts('chat.diagramGraph.refinedFrom')}</strong>:{' '}
                      {currentLineage.previousTitle}
                    </p>
                  ) : null}
                  <p className={styles.contextSection}>
                    <strong>{ts('chat.diagramGraph.detailsPrompt')}</strong>: {current.prompt}
                  </p>
                  <Button
                    type="button"
                    size="sm"
                    variant="secondary"
                    disabled={working}
                    onClick={() => requestRegenerate()}
                  >
                    {ts('chat.diagramGraph.regenerate')}
                  </Button>
                </div>
              )}
            </div>
          ) : null}

          {wireframeMode && gapsOpen ? (
            <div
              className={`${styles.sheetPanel} ${styles.sheetPanelTall}`}
              role="tabpanel"
              data-diagram-sheet="gaps"
            >
              <WireframeGapsSheet />
            </div>
          ) : null}

          {wireframeMode && actionsOpen ? (
            <div
              className={`${styles.sheetPanel} ${styles.sheetPanelCompact}`}
              role="tabpanel"
              data-diagram-sheet="actions"
            >
              <WireframeActionsSheet />
            </div>
          ) : null}

          <div className={styles.promptDock}>
            {composeVoice.voice.state.error ? (
              <VoiceInputErrorBanner
                errorKey={composeVoice.voice.state.error}
                onDismiss={composeVoice.voice.dismissError}
                labels={composeVoice.voiceLabels}
              />
            ) : null}
            <div className={styles.inputComposer}>
              <div className={styles.composerBody}>
                <textarea
                  ref={textareaRef}
                  className={styles.input}
                  value={composerDraft}
                  disabled={ensuring}
                  placeholder={
                    wireframeMode
                      ? ts('chat.wireframePack.composerPlaceholder')
                      : defaultRefineCurrent
                        ? ts('chat.diagramGraph.composerRefinePlaceholder')
                        : ts('chat.diagramGraph.composerPlaceholder')
                  }
                  aria-label={
                    wireframeMode
                      ? ts('chat.wireframePack.composerInput')
                      : ts('chat.diagramGraph.composerInput')
                  }
                  onChange={(event) => {
                    const value = event.target.value
                    setComposerDraft(value)
                    composeVoice.syncBaseFromExternalText(value)
                  }}
                  onKeyDown={onKeyDown}
                  rows={3}
                />
              </div>
              <div className={styles.footer}>
                <div className={styles.leftCluster}>
                  <div className={styles.menuWrap} ref={typeMenuRef}>
                    <Chip
                      active={typeMenuOpen}
                      className={styles.modeChip}
                      aria-expanded={typeMenuOpen}
                      aria-haspopup="listbox"
                      aria-label={ts('chat.diagramGraph.typeHints')}
                      disabled={working}
                      onClick={() => setTypeMenuOpen((open) => !open)}
                    >
                      <Shapes size={14} strokeWidth={1.75} aria-hidden />
                      <span>{ts(`chat.diagramGraph.type.${typeHint}`)}</span>
                      <span aria-hidden>▾</span>
                    </Chip>
                    {typeMenuOpen ? (
                      <div className={styles.dropdownAnchor} role="listbox">
                        {TYPE_HINTS.map((option) => {
                          const active = option === typeHint
                          return (
                            <button
                              key={option}
                              type="button"
                              role="option"
                              aria-selected={active}
                              className={`${styles.menuItem} ${active ? styles.menuItemActive : ''}`}
                              onClick={() => {
                                setTypeHint(option)
                                setTypeMenuOpen(false)
                              }}
                            >
                              {ts(`chat.diagramGraph.type.${option}`)}
                            </button>
                          )
                        })}
                      </div>
                    ) : null}
                  </div>
                  {!wireframeMode && currentArtifactId ? (
                    <>
                      <Chip
                        active={defaultRefineCurrent || refineMode}
                        className={styles.modeChip}
                        aria-pressed={defaultRefineCurrent || refineMode}
                        disabled={working}
                        onClick={() => setCreateAsNew(false)}
                      >
                        <Pencil size={12} strokeWidth={1.75} aria-hidden />
                        <span>{ts('chat.diagramGraph.refineCurrent')}</span>
                      </Chip>
                      <Chip
                        active={createAsNew || looksLikeNewDiagramRequest(composerDraft)}
                        className={styles.modeChip}
                        aria-pressed={createAsNew || looksLikeNewDiagramRequest(composerDraft)}
                        disabled={working}
                        onClick={() => setCreateAsNew(true)}
                      >
                        <span>{ts('chat.diagramGraph.create')}</span>
                      </Chip>
                    </>
                  ) : null}
                </div>
                <div className={styles.rightCluster}>
                  <VoiceInputDock {...composeVoice.dockProps} inline />
                  <ComposerSendStopButton
                    stopVisible={stopVisible}
                    onStop={() => cancelGenerate()}
                    sendDisabled={!canSend}
                    onSend={onSend}
                    sendLabel={
                      defaultRefineCurrent
                        ? ts('chat.diagramGraph.sendRefine')
                        : ts('chat.diagramGraph.send')
                    }
                  />
                </div>
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  )
}
