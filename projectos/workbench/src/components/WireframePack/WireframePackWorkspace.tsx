import { useEffect, useMemo, useRef, type ReactNode } from 'react'
import {
  ChevronDown,
  ChevronRight,
  NotebookPen,
  Pin,
  PinOff,
  PanelLeft,
} from 'lucide-react'
import { metaFromPack } from '@contracts/index'
import { useI18n } from '../../i18n'
import { useWireframePackStore } from '../../state/wireframePackStore'
import { useWorkbenchStore } from '../../state/workbenchStore'
import {
  buildDiagramSampleWireframePack,
} from '../DiagramGraph/sample/diagramGraphSampleData'
import { useDiagramGraphSampleStore } from '../DiagramGraph/sample/diagramGraphSampleStore'
import Button from '../ui/Button'
import { useRevealRail } from './useRevealRail'
import styles from './WireframePackWorkspace.module.css'

const LEFT_PIN_KEY = 'projectos.wireframe.leftRailPinned'
const RIGHT_PIN_KEY = 'projectos.wireframe.rightRailPinned'

function CollapsibleSection({
  title,
  open,
  onToggle,
  children,
  empty,
}: {
  title: string
  open: boolean
  onToggle: () => void
  children: ReactNode
  empty?: boolean
}) {
  return (
    <div className={styles.sideSection}>
      <button
        type="button"
        className={styles.sectionToggle}
        aria-expanded={open}
        onClick={onToggle}
      >
        {open ? <ChevronDown size={12} aria-hidden /> : <ChevronRight size={12} aria-hidden />}
        <span>{title}</span>
      </button>
      {open ? (
        empty ? <p className={styles.hint}>{children}</p> : children
      ) : null}
    </div>
  )
}

/**
 * Wireframe Screen Pack workspace hosted inside Diagram Graph (not a parallel overlay).
 * Actions / Gaps live in DiagramGoalComposer bookmark tabs — this surface is rail + stage + notebook.
 */
export default function WireframePackWorkspace() {
  const project = useWorkbenchStore((s) => s.project)
  const { ts } = useI18n()

  const packs = useWireframePackStore((s) => s.packs)
  const currentPack = useWireframePackStore((s) => s.currentPack)
  const currentScreenId = useWireframePackStore((s) => s.currentScreenId)
  const expandedPackIds = useWireframePackStore((s) => s.expandedPackIds)
  const stageMode = useWireframePackStore((s) => s.stageMode)
  const previewHtml = useWireframePackStore((s) => s.previewHtml)
  const implementBrief = useWireframePackStore((s) => s.implementBrief)
  const busy = useWireframePackStore((s) => s.busy)
  const error = useWireframePackStore((s) => s.error)
  const pendingPackUpdate = useWireframePackStore((s) => s.pendingPackUpdate)
  const acceptPackUpdate = useWireframePackStore((s) => s.acceptPackUpdate)
  const dismissPackUpdate = useWireframePackStore((s) => s.dismissPackUpdate)
  const collapsedNotebookSections = useWireframePackStore((s) => s.collapsedNotebookSections)
  const setPreviewHtml = useWireframePackStore((s) => s.setPreviewHtml)
  const loadForWorkspace = useWireframePackStore((s) => s.loadForWorkspace)
  const selectPack = useWireframePackStore((s) => s.selectPack)
  const selectScreen = useWireframePackStore((s) => s.selectScreen)
  const focusPackLevel = useWireframePackStore((s) => s.focusPackLevel)
  const togglePackExpanded = useWireframePackStore((s) => s.togglePackExpanded)
  const toggleNotebookSection = useWireframePackStore((s) => s.toggleNotebookSection)
  const clear = useWireframePackStore((s) => s.clear)

  const leftRail = useRevealRail(LEFT_PIN_KEY)
  const rightRail = useRevealRail(RIGHT_PIN_KEY)
  const projectId = project?.projectId
  const previousProjectIdRef = useRef<string | undefined>(undefined)

  useEffect(() => {
    const previous = previousProjectIdRef.current
    previousProjectIdRef.current = projectId
    // Only clear when switching to a different workspace — never on first mount /
    // remount of the same project (that race wiped loadForWorkspace / sample hydrate).
    if (previous !== undefined && previous !== projectId) {
      clear()
    }
  }, [projectId, clear])

  useEffect(() => {
    if (!projectId) return
    void (async () => {
      await loadForWorkspace()
      const state = useWireframePackStore.getState()
      if (state.currentPack) return
      if (state.packs.length > 0) {
        const first = state.packs[0]
        if (first) await state.selectPack(first.id)
        return
      }
      // Offline / in-memory preview fallback while Diagram Graph sample mode is on.
      if (!useDiagramGraphSampleStore.getState().enabled) return
      const pack = buildDiagramSampleWireframePack()
      useWireframePackStore.setState({
        packs: [metaFromPack(pack)],
        currentPack: pack,
        currentScreenId: null,
        expandedPackIds: state.expandedPackIds.includes(pack.id)
          ? state.expandedPackIds
          : [...state.expandedPackIds, pack.id],
        error: null,
        busy: false,
      })
    })()
  }, [projectId, loadForWorkspace])

  const stagePack = pendingPackUpdate?.proposedPack ?? currentPack

  const currentScreen = useMemo(
    () => stagePack?.screens.find((screen) => screen.id === currentScreenId) ?? null,
    [stagePack, currentScreenId],
  )

  const packFocused = Boolean(currentPack) && currentScreenId === null

  const visibleFlow = useMemo(() => {
    if (!stagePack) return []
    if (!currentScreenId) return stagePack.flow
    return stagePack.flow.filter(
      (edge) =>
        edge.fromScreenId === currentScreenId || edge.toScreenId === currentScreenId,
    )
  }, [stagePack, currentScreenId])

  const regionsOpen = !collapsedNotebookSections.includes('regions')
  const nonGoalsOpen = !collapsedNotebookSections.includes('nonGoals')
  const hasPackActivity = Boolean(currentPack) || packs.length > 0
  const hasNotebookActivity = Boolean(
    currentPack &&
      (currentPack.flow.length > 0 ||
        currentPack.nonGoals.length > 0 ||
        implementBrief ||
        (currentScreen && currentScreen.regions.length > 0)),
  )

  const onPackRowClick = (packId: string) => {
    if (currentPack?.id === packId) {
      focusPackLevel()
      return
    }
    void selectPack(packId)
  }

  return (
    <div className={styles.root} data-wireframe-pack-workspace="">
      <div className={styles.body}>
        <div
          className={styles.leftSlot}
          data-revealed={leftRail.revealed ? 'true' : 'false'}
          data-pinned={leftRail.pinned ? 'true' : 'false'}
          onPointerEnter={leftRail.onPointerEnter}
          onPointerLeave={leftRail.onPointerLeave}
        >
          <div className={styles.leftEdgeHit} aria-hidden />
          <aside
            className={`${styles.revealRail} ${styles.revealRailLeft} ${
              leftRail.revealed ? styles.revealRailRevealed : ''
            }`}
            aria-label={ts('chat.wireframePack.rail')}
          >
            <div className={styles.collapsedStrip}>
              <button
                type="button"
                className={`${styles.pinButton} ${leftRail.pinned ? styles.pinButtonActive : ''}`}
                aria-pressed={leftRail.pinned}
                aria-label={
                  leftRail.pinned
                    ? ts('chat.wireframePack.unpinRail')
                    : ts('chat.wireframePack.pinRail')
                }
                title={
                  leftRail.pinned
                    ? ts('chat.wireframePack.unpinRail')
                    : ts('chat.wireframePack.pinRail')
                }
                onClick={leftRail.togglePin}
              >
                <PanelLeft size={14} aria-hidden />
              </button>
              <span
                className={`${styles.dot} ${hasPackActivity ? styles.dotActive : ''}`}
                aria-hidden
              />
            </div>

            <div className={styles.revealPanel}>
              <div className={styles.revealHeader}>
                <h3 className={styles.revealTitle}>{ts('chat.wireframePack.packs')}</h3>
                <button
                  type="button"
                  className={`${styles.pinButton} ${leftRail.pinned ? styles.pinButtonActive : ''}`}
                  aria-pressed={leftRail.pinned}
                  aria-label={
                    leftRail.pinned
                      ? ts('chat.wireframePack.unpinRail')
                      : ts('chat.wireframePack.pinRail')
                  }
                  title={
                    leftRail.pinned
                      ? ts('chat.wireframePack.unpinRail')
                      : ts('chat.wireframePack.pinRail')
                  }
                  onClick={leftRail.togglePin}
                >
                  {leftRail.pinned ? (
                    <PinOff size={14} aria-hidden />
                  ) : (
                    <Pin size={14} aria-hidden />
                  )}
                </button>
              </div>
              <div className={styles.revealBody}>
                {packs.length === 0 ? (
                  <div className={styles.emptyRail}>{ts('chat.wireframePack.packsEmpty')}</div>
                ) : (
                  packs.map((pack) => {
                    const expanded = expandedPackIds.includes(pack.id)
                    const packActive = currentPack?.id === pack.id && packFocused
                    const packCurrent = currentPack?.id === pack.id
                    const screens =
                      packCurrent && stagePack ? stagePack.screens : []
                    return (
                      <div key={pack.id} className={styles.railTree}>
                        <div
                          className={`${styles.railPackRow} ${
                            packActive
                              ? styles.railItemActive
                              : packCurrent
                                ? styles.railPackCurrent
                                : ''
                          }`}
                        >
                          <button
                            type="button"
                            className={styles.railExpand}
                            aria-expanded={expanded}
                            aria-label={
                              expanded
                                ? ts('chat.wireframePack.collapsePack')
                                : ts('chat.wireframePack.expandPack')
                            }
                            onClick={(event) => {
                              event.stopPropagation()
                              if (!packCurrent) {
                                void selectPack(pack.id)
                                return
                              }
                              togglePackExpanded(pack.id)
                            }}
                          >
                            {expanded ? (
                              <ChevronDown size={12} aria-hidden />
                            ) : (
                              <ChevronRight size={12} aria-hidden />
                            )}
                          </button>
                          <button
                            type="button"
                            className={styles.railPackButton}
                            onClick={() => onPackRowClick(pack.id)}
                          >
                            <span>{pack.title}</span>
                            <span className={styles.railMeta}>
                              {pack.status}
                              {pack.version > 0 ? ` · v${pack.version}` : ''} ·{' '}
                              {pack.screenCount} {ts('chat.wireframePack.screens')}
                            </span>
                          </button>
                        </div>
                        {expanded && packCurrent ? (
                          <div className={styles.railChildren} role="group">
                            {screens.map((screen) => (
                              <button
                                key={screen.id}
                                type="button"
                                className={`${styles.railScreenItem} ${
                                  currentScreenId === screen.id ? styles.railItemActive : ''
                                }`}
                                onClick={() => selectScreen(screen.id)}
                              >
                                <span>{screen.title}</span>
                                <span className={styles.railMeta}>{screen.role}</span>
                              </button>
                            ))}
                          </div>
                        ) : null}
                      </div>
                    )
                  })
                )}
              </div>
            </div>
          </aside>
        </div>

        <div className={styles.main}>
          {error ? <div className={styles.errorBanner}>{error}</div> : null}
          {pendingPackUpdate ? (
            <div className={styles.errorBanner} data-wireframe-pending-update="">
              <div>{ts('chat.wireframePack.pendingUpdateReview')}</div>
              <div>{pendingPackUpdate.summary}</div>
              <div>
                <Button
                  type="button"
                  size="sm"
                  variant="primary"
                  disabled={busy}
                  onClick={() => void acceptPackUpdate()}
                >
                  {ts('chat.wireframePack.acceptPackUpdate')}
                </Button>
                <Button
                  type="button"
                  size="sm"
                  variant="ghost"
                  disabled={busy}
                  onClick={dismissPackUpdate}
                >
                  {ts('chat.wireframePack.dismissPackUpdate')}
                </Button>
              </div>
            </div>
          ) : null}
          {busy && !currentPack ? (
            <div className={styles.loading}>{ts('chat.wireframePack.generating')}</div>
          ) : !currentPack ? (
            <div className={styles.empty}>{ts('chat.wireframePack.emptyInDiagram')}</div>
          ) : packFocused ? (
            <div className={styles.stage}>
              <div className={styles.pane}>
                {(stagePack ?? currentPack).coverHtml ? (
                  <iframe
                    className={styles.frame}
                    title={ts('chat.wireframePack.coverPreview')}
                    sandbox=""
                    srcDoc={(stagePack ?? currentPack).coverHtml}
                  />
                ) : (
                  <div className={styles.introCard}>
                    <h2 className={styles.introTitle}>{(stagePack ?? currentPack).title}</h2>
                    <p className={styles.introBody}>{(stagePack ?? currentPack).prompt}</p>
                    <div className={styles.introMeta}>
                      <span className={styles.statusChip}>
                        {(stagePack ?? currentPack).status}
                        {(stagePack ?? currentPack).version > 0
                          ? ` v${(stagePack ?? currentPack).version}`
                          : ''}
                      </span>
                      <span className={styles.statusChip}>
                        {(stagePack ?? currentPack).screens.length}{' '}
                        {ts('chat.wireframePack.screens')}
                      </span>
                      <span className={styles.statusChip}>
                        {(stagePack ?? currentPack).fidelity}
                      </span>
                    </div>
                  </div>
                )}
              </div>
            </div>
          ) : !currentScreen ? (
            <div className={styles.empty}>{ts('chat.wireframePack.emptyInDiagram')}</div>
          ) : (
            <div
              className={`${styles.stage} ${stageMode === 'split' ? styles.stageSplit : ''}`}
            >
              <div className={styles.pane}>
                {stageMode === 'split' ? (
                  <div className={styles.paneLabel}>
                    {ts('chat.wireframePack.wireframePane')}
                  </div>
                ) : null}
                <iframe
                  className={styles.frame}
                  title={
                    currentScreen.title
                      ? `${ts('chat.wireframePack.preview')} · ${currentScreen.title}`
                      : ts('chat.wireframePack.preview')
                  }
                  sandbox=""
                  srcDoc={currentScreen.html ?? ''}
                />
              </div>
              {stageMode === 'split' ? (
                <div className={styles.pane}>
                  <div className={styles.paneLabel}>
                    {ts('chat.wireframePack.previewPane')}
                  </div>
                  {previewHtml.trim() ? (
                    <iframe
                      className={styles.frame}
                      title={ts('chat.wireframePack.previewCompare')}
                      sandbox=""
                      srcDoc={previewHtml}
                    />
                  ) : (
                    <textarea
                      className={styles.previewEditor}
                      value={previewHtml}
                      placeholder={ts('chat.wireframePack.previewPlaceholder')}
                      onChange={(event) => setPreviewHtml(event.target.value)}
                      aria-label={ts('chat.wireframePack.previewPlaceholder')}
                    />
                  )}
                </div>
              ) : null}
            </div>
          )}
        </div>

        <div
          className={styles.rightSlot}
          data-revealed={rightRail.revealed ? 'true' : 'false'}
          data-pinned={rightRail.pinned ? 'true' : 'false'}
          onPointerEnter={rightRail.onPointerEnter}
          onPointerLeave={rightRail.onPointerLeave}
        >
          <div className={styles.rightEdgeHit} aria-hidden />
          <aside
            className={`${styles.revealRail} ${styles.revealRailRight} ${
              rightRail.revealed ? styles.revealRailRevealed : ''
            }`}
            aria-label={ts('chat.wireframePack.notebook')}
          >
            <div className={styles.collapsedStrip}>
              <button
                type="button"
                className={`${styles.pinButton} ${rightRail.pinned ? styles.pinButtonActive : ''}`}
                aria-pressed={rightRail.pinned}
                aria-label={
                  rightRail.pinned
                    ? ts('chat.wireframePack.unpinNotebook')
                    : ts('chat.wireframePack.pinNotebook')
                }
                title={
                  rightRail.pinned
                    ? ts('chat.wireframePack.unpinNotebook')
                    : ts('chat.wireframePack.pinNotebook')
                }
                onClick={rightRail.togglePin}
              >
                <NotebookPen size={14} aria-hidden />
              </button>
              <span
                className={`${styles.dot} ${hasNotebookActivity ? styles.dotActive : ''}`}
                aria-hidden
              />
            </div>

            <div className={styles.revealPanel}>
              <div className={styles.revealHeader}>
                <h3 className={styles.revealTitle}>{ts('chat.wireframePack.notebook')}</h3>
                <button
                  type="button"
                  className={`${styles.pinButton} ${rightRail.pinned ? styles.pinButtonActive : ''}`}
                  aria-pressed={rightRail.pinned}
                  aria-label={
                    rightRail.pinned
                      ? ts('chat.wireframePack.unpinNotebook')
                      : ts('chat.wireframePack.pinNotebook')
                  }
                  title={
                    rightRail.pinned
                      ? ts('chat.wireframePack.unpinNotebook')
                      : ts('chat.wireframePack.pinNotebook')
                  }
                  onClick={rightRail.togglePin}
                >
                  {rightRail.pinned ? (
                    <PinOff size={14} aria-hidden />
                  ) : (
                    <Pin size={14} aria-hidden />
                  )}
                </button>
              </div>
              <div className={styles.revealBody}>
                <div className={styles.sideSection}>
                  <h3>{ts('chat.wireframePack.flow')}</h3>
                  {visibleFlow.length > 0 && currentPack ? (
                    <ul className={styles.flowList}>
                      {visibleFlow.map((edge) => {
                        const from =
                          (stagePack ?? currentPack).screens.find((s) => s.id === edge.fromScreenId)
                            ?.title ?? edge.fromScreenId
                        const to =
                          (stagePack ?? currentPack).screens.find((s) => s.id === edge.toScreenId)?.title ??
                          edge.toScreenId
                        const jumpTarget =
                          currentScreenId && edge.fromScreenId === currentScreenId
                            ? edge.toScreenId
                            : currentScreenId && edge.toScreenId === currentScreenId
                              ? edge.fromScreenId
                              : edge.toScreenId
                        return (
                          <li key={edge.id}>
                            <button
                              type="button"
                              className={styles.flowJump}
                              onClick={() => selectScreen(jumpTarget)}
                            >
                              {from} → {to}
                              {edge.label ? ` · ${edge.label}` : ''}
                            </button>
                          </li>
                        )
                      })}
                    </ul>
                  ) : (
                    <p className={styles.hint}>
                      {currentScreenId
                        ? ts('chat.wireframePack.flowEmptyForScreen')
                        : ts('chat.wireframePack.flowEmpty')}
                    </p>
                  )}
                </div>

                <CollapsibleSection
                  title={ts('chat.wireframePack.regions')}
                  open={regionsOpen}
                  onToggle={() => toggleNotebookSection('regions')}
                  empty={!currentScreen || currentScreen.regions.length === 0}
                >
                  {currentScreen && currentScreen.regions.length > 0 ? (
                    <ul className={styles.regionList}>
                      {currentScreen.regions.map((region) => (
                        <li key={region.id}>
                          <strong>{region.label}</strong>
                          {region.cta ? ` · ${region.cta}` : ''}
                          {region.intentBrief ? <div>{region.intentBrief}</div> : null}
                        </li>
                      ))}
                    </ul>
                  ) : (
                    ts('chat.wireframePack.regionsEmpty')
                  )}
                </CollapsibleSection>

                <CollapsibleSection
                  title={ts('chat.wireframePack.nonGoals')}
                  open={nonGoalsOpen}
                  onToggle={() => toggleNotebookSection('nonGoals')}
                  empty={!currentPack?.nonGoals?.length}
                >
                  {currentPack?.nonGoals?.length ? (
                    <ul className={styles.flowList}>
                      {currentPack.nonGoals.map((item) => (
                        <li key={item}>{item}</li>
                      ))}
                    </ul>
                  ) : (
                    ts('chat.wireframePack.nonGoalsEmpty')
                  )}
                </CollapsibleSection>

                {implementBrief ? (
                  <div className={styles.sideSection}>
                    <h3>{ts('chat.wireframePack.brief')}</h3>
                    <p className={styles.hint}>{implementBrief.acceptanceRef}</p>
                    <pre className={styles.briefBox}>{implementBrief.promptForAgent}</pre>
                  </div>
                ) : null}
              </div>
            </div>
          </aside>
        </div>
      </div>
    </div>
  )
}
