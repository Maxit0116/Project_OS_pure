import { useEffect, useMemo, useRef, useState } from 'react'
import { ChevronDown } from 'lucide-react'
import { useI18n } from '../../i18n'
import { useWireframePackStore } from '../../state/wireframePackStore'
import { useWorkbenchStore } from '../../state/workbenchStore'
import Button from '../ui/Button'
import TextInput from '../ui/TextInput'
import styles from './WireframeComposerSheets.module.css'

export function WireframeGapsSheet() {
  const { ts } = useI18n()
  const currentPack = useWireframePackStore((s) => s.currentPack)
  const currentScreenId = useWireframePackStore((s) => s.currentScreenId)
  const gaps = useWireframePackStore((s) => s.gaps)
  const gapsFilterScreenId = useWireframePackStore((s) => s.gapsFilterScreenId)
  const setGapsFilterScreenId = useWireframePackStore((s) => s.setGapsFilterScreenId)
  const upsertGap = useWireframePackStore((s) => s.upsertGap)
  const acceptIntentional = useWireframePackStore((s) => s.acceptIntentional)
  const closeGap = useWireframePackStore((s) => s.closeGap)
  const [gapDraft, setGapDraft] = useState('')

  const openGaps = useMemo(() => {
    const open = gaps.filter((gap) => gap.status === 'open' || gap.status === 'fixing')
    if (!gapsFilterScreenId) return open
    return open.filter((gap) => gap.screenId === gapsFilterScreenId)
  }, [gaps, gapsFilterScreenId])

  const defaultScreenId =
    gapsFilterScreenId ?? currentScreenId ?? currentPack?.screens[0]?.id ?? null

  const onAddGap = () => {
    if (!defaultScreenId || !gapDraft.trim()) return
    void upsertGap({
      screenId: defaultScreenId,
      layer: 'layout',
      severity: 'major',
      summary: gapDraft.trim(),
    })
    setGapDraft('')
  }

  if (!currentPack) {
    return <p className={styles.empty}>{ts('chat.wireframePack.gapsNeedPack')}</p>
  }

  return (
    <div className={styles.sheet} data-wireframe-gaps-sheet="">
      <div className={styles.filterRow}>
        <label className={styles.filterLabel} htmlFor="wireframe-gaps-filter">
          {ts('chat.wireframePack.gapsFilter')}
        </label>
        <select
          id="wireframe-gaps-filter"
          className={styles.filterSelect}
          value={gapsFilterScreenId ?? ''}
          onChange={(event) =>
            setGapsFilterScreenId(event.target.value ? event.target.value : null)
          }
        >
          <option value="">{ts('chat.wireframePack.gapsFilterAll')}</option>
          {currentPack.screens.map((screen) => (
            <option key={screen.id} value={screen.id}>
              {screen.title}
            </option>
          ))}
        </select>
      </div>

      <div className={styles.addRow}>
        <TextInput
          fieldClassName={styles.addField}
          size="sm"
          value={gapDraft}
          onChange={(event) => setGapDraft(event.target.value)}
          placeholder={ts('chat.wireframePack.gapPlaceholder')}
          disabled={!defaultScreenId}
          aria-label={ts('chat.wireframePack.gapPlaceholder')}
        />
        <Button
          type="button"
          size="sm"
          variant="secondary"
          disabled={!defaultScreenId || !gapDraft.trim()}
          onClick={onAddGap}
        >
          {ts('chat.wireframePack.addGap')}
        </Button>
      </div>

      {openGaps.length === 0 ? (
        <p className={styles.empty}>{ts('chat.wireframePack.gapsEmpty')}</p>
      ) : (
        <ul className={styles.gapList}>
          {openGaps.map((gap) => {
            const screenTitle =
              currentPack.screens.find((screen) => screen.id === gap.screenId)?.title ??
              gap.screenId
            return (
              <li key={gap.id} className={styles.gapItem}>
                <strong>
                  [{gap.layer}/{gap.severity}] {gap.summary}
                </strong>
                <span className={styles.gapMeta}>{screenTitle}</span>
                <div className={styles.gapActions}>
                  <Button
                    type="button"
                    size="sm"
                    variant="secondary"
                    onClick={() => void closeGap(gap.id)}
                  >
                    {ts('chat.wireframePack.closeGap')}
                  </Button>
                  <Button
                    type="button"
                    size="sm"
                    variant="ghost"
                    onClick={() => {
                      const note = window.prompt(ts('chat.wireframePack.intentionalPrompt'))
                      if (note?.trim()) {
                        void acceptIntentional(gap.id, note.trim())
                      }
                    }}
                  >
                    {ts('chat.wireframePack.acceptIntentional')}
                  </Button>
                </div>
              </li>
            )
          })}
        </ul>
      )}
    </div>
  )
}

export function WireframeActionsSheet() {
  const { ts } = useI18n()
  const pushToast = useWorkbenchStore((s) => s.pushToast)
  const selectedNodeId = useWorkbenchStore((s) => s.selectedNodeId)

  const currentPack = useWireframePackStore((s) => s.currentPack)
  const currentScreenId = useWireframePackStore((s) => s.currentScreenId)
  const pendingPackUpdate = useWireframePackStore((s) => s.pendingPackUpdate)
  const acceptPackUpdate = useWireframePackStore((s) => s.acceptPackUpdate)
  const dismissPackUpdate = useWireframePackStore((s) => s.dismissPackUpdate)
  const stageMode = useWireframePackStore((s) => s.stageMode)
  const busy = useWireframePackStore((s) => s.busy)
  const setStageMode = useWireframePackStore((s) => s.setStageMode)
  const deleteScreen = useWireframePackStore((s) => s.deleteScreen)
  const freeze = useWireframePackStore((s) => s.freeze)
  const buildImplementBrief = useWireframePackStore((s) => s.buildImplementBrief)
  const handOffImplementToAgent = useWireframePackStore((s) => s.handOffImplementToAgent)
  const scanStructGaps = useWireframePackStore((s) => s.scanStructGaps)
  const bindSelectedFeature = useWireframePackStore((s) => s.bindSelectedFeature)
  const markRealized = useWireframePackStore((s) => s.markRealized)

  const currentScreen =
    currentPack?.screens.find((screen) => screen.id === currentScreenId) ?? null
  const canFreeze = Boolean(currentPack && currentPack.status === 'draft')
  const canImplement = Boolean(
    currentPack && (currentPack.status === 'frozen' || currentPack.status === 'realized'),
  )
  const [freezeMenuOpen, setFreezeMenuOpen] = useState(false)
  const freezeMenuRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    if (!freezeMenuOpen) return
    const onPointerDown = (event: MouseEvent) => {
      if (!freezeMenuRef.current?.contains(event.target as Node)) {
        setFreezeMenuOpen(false)
      }
    }
    window.document.addEventListener('mousedown', onPointerDown)
    return () => window.document.removeEventListener('mousedown', onPointerDown)
  }, [freezeMenuOpen])

  const onFreeze = async (mode: 'full' | 'main_path' = 'full') => {
    const frozen = await freeze(mode)
    if (frozen) {
      pushToast({
        type: 'success',
        message: ts('chat.wireframePack.freezeSuccess', {
          version: String(frozen.version),
          mode: frozen.freezeMeta?.mode ?? mode,
        }),
        autoDismiss: 2500,
      })
    }
  }

  const onImplement = async () => {
    const brief = await buildImplementBrief()
    if (!brief) return
    try {
      await navigator.clipboard.writeText(brief.promptForAgent)
      pushToast({
        type: 'success',
        message: ts('chat.wireframePack.briefCopied'),
        autoDismiss: 2500,
      })
    } catch {
      pushToast({
        type: 'info',
        message: ts('chat.wireframePack.briefReady'),
        autoDismiss: 2500,
      })
    }
  }

  const onHandOff = async () => {
    const brief = await handOffImplementToAgent()
    if (brief) {
      pushToast({
        type: 'success',
        message: ts('chat.wireframePack.handOffSuccess', {
          ref: brief.acceptanceRef,
        }),
        autoDismiss: 3500,
      })
    }
  }

  const onAccept = async () => {
    const realized = await markRealized()
    if (realized) {
      pushToast({
        type: 'success',
        message: ts('chat.wireframePack.acceptSuccess'),
        autoDismiss: 4000,
      })
      pushToast({
        type: 'info',
        message: realized.featureId
          ? ts('chat.wireframePack.featuresSyncHintBound', {
              featureId: realized.featureId,
            })
          : ts('chat.wireframePack.featuresSyncHint'),
        autoDismiss: 5000,
      })
    }
  }

  if (!currentPack) {
    return <p className={styles.empty}>{ts('chat.wireframePack.actionsNeedPack')}</p>
  }

  return (
    <div className={styles.toolbar} data-wireframe-actions-sheet="" role="toolbar" aria-label={ts('chat.wireframePack.actionsSheet')}>
      {pendingPackUpdate ? (
        <div className={styles.cluster} data-wireframe-pending-update-actions="">
          <span className={styles.hint}>{pendingPackUpdate.summary}</span>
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
      ) : null}
      <div className={styles.segment} role="group" aria-label={ts('chat.wireframePack.actionsView')}>
        <button
          type="button"
          className={`${styles.segmentBtn} ${
            stageMode === 'wireframe' ? styles.segmentBtnActive : ''
          }`}
          aria-pressed={stageMode === 'wireframe'}
          onClick={() => setStageMode('wireframe')}
        >
          {ts('chat.wireframePack.modeWireframeShort')}
        </button>
        <button
          type="button"
          className={`${styles.segmentBtn} ${
            stageMode === 'split' ? styles.segmentBtnActive : ''
          }`}
          aria-pressed={stageMode === 'split'}
          onClick={() => setStageMode('split')}
        >
          {ts('chat.wireframePack.modeSplitShort')}
        </button>
      </div>

      <span className={styles.divider} aria-hidden />

      <div className={styles.cluster} ref={freezeMenuRef}>
        <div className={styles.splitAction}>
          <Button
            type="button"
            size="sm"
            variant="secondary"
            className={styles.splitActionMain}
            disabled={!canFreeze || busy}
            title={ts('chat.wireframePack.freeze')}
            onClick={() => {
              setFreezeMenuOpen(false)
              void onFreeze('full')
            }}
          >
            {ts('chat.wireframePack.freezeShort')}
          </Button>
          <button
            type="button"
            className={styles.splitActionChevron}
            disabled={!canFreeze || busy}
            aria-expanded={freezeMenuOpen}
            aria-haspopup="menu"
            aria-label={ts('chat.wireframePack.freezeMenu')}
            title={ts('chat.wireframePack.freezeMainPathHint')}
            onClick={() => setFreezeMenuOpen((open) => !open)}
          >
            <ChevronDown size={12} aria-hidden />
          </button>
        </div>
        {freezeMenuOpen ? (
          <div className={styles.menu} role="menu">
            <button
              type="button"
              role="menuitem"
              className={styles.menuItem}
              disabled={!canFreeze || busy}
              title={ts('chat.wireframePack.freezeMainPathHint')}
              onClick={() => {
                setFreezeMenuOpen(false)
                void onFreeze('main_path')
              }}
            >
              {ts('chat.wireframePack.freezeMainPath')}
            </button>
          </div>
        ) : null}
      </div>

      <span className={styles.divider} aria-hidden />

      <div className={styles.cluster}>
        <Button
          type="button"
          size="sm"
          variant="primary"
          disabled={!canImplement || busy}
          title={
            canImplement
              ? ts('chat.wireframePack.implement')
              : ts('chat.wireframePack.implementDisabled')
          }
          onClick={() => void onImplement()}
        >
          {ts('chat.wireframePack.implementShort')}
        </Button>
        <Button
          type="button"
          size="sm"
          variant="secondary"
          disabled={!canImplement || busy}
          title={ts('chat.wireframePack.handOffAgent')}
          onClick={() => void onHandOff()}
        >
          {ts('chat.wireframePack.handOffAgentShort')}
        </Button>
        <Button
          type="button"
          size="sm"
          variant="secondary"
          disabled={!canImplement || busy}
          title={ts('chat.wireframePack.accept')}
          onClick={() => void onAccept()}
        >
          {ts('chat.wireframePack.acceptShort')}
        </Button>
      </div>

      <span className={styles.divider} aria-hidden />

      <div className={styles.cluster}>
        <Button
          type="button"
          size="sm"
          variant="ghost"
          disabled={busy}
          title={ts('chat.wireframePack.scanStruct')}
          onClick={() => void scanStructGaps()}
        >
          {ts('chat.wireframePack.scanStructShort')}
        </Button>
        <Button
          type="button"
          size="sm"
          variant="ghost"
          disabled={!selectedNodeId || busy}
          title={
            selectedNodeId
              ? ts('chat.wireframePack.bindFeatureHint')
              : ts('chat.wireframePack.bindFeatureDisabled')
          }
          onClick={() => void bindSelectedFeature()}
        >
          {ts('chat.wireframePack.bindFeatureShort')}
        </Button>
        {currentPack.status === 'draft' && currentScreen ? (
          <Button
            type="button"
            size="sm"
            variant="ghost"
            disabled={busy || currentPack.screens.length <= 1}
            title={ts('chat.wireframePack.deleteScreen')}
            onClick={() => void deleteScreen(currentScreen.id)}
          >
            {ts('chat.wireframePack.deleteScreenShort')}
          </Button>
        ) : null}
      </div>
    </div>
  )
}
