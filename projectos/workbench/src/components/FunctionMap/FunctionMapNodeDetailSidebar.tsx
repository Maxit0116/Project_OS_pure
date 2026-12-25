import { useContext, useEffect, useMemo } from 'react'
import { MousePointerClick, X } from 'lucide-react'
import type { FunctionalNode } from '@contracts/index'
import { useI18n } from '../../i18n'
import { useWorkbenchStore } from '../../state/workbenchStore'
import Chip from '../ui/Chip'
import { hasOpenOverlay } from '../overlays/overlayStack'
import C4NodeDetailDrawer from './C4NodeDetailDrawer'
import { FunctionMapContext } from './FunctionMapContext'
import { useMapNodeComposerStore } from '../../state/mapNodeComposerStore'
import { buildNodeUnderstanding } from './codeFileUnderstanding'
import { codeNodeDisplayTitle, isCodeElementNode } from './codeNodeInteraction'
import styles from './FunctionMapNodeDetailSidebar.module.css'

interface Props {
  onClose?: () => void
}

function isTypingTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false
  return (
    target.tagName === 'INPUT' ||
    target.tagName === 'TEXTAREA' ||
    target.tagName === 'SELECT' ||
    target.isContentEditable
  )
}

function inspectorNodeTitle(node: FunctionalNode): string {
  return isCodeElementNode(node) ? codeNodeDisplayTitle(node) : node.name
}

/**
 * Function Map left inspector: one sidebar with Map and Node attributes.
 * Safe when FunctionMapProvider is absent (no graph yet).
 */
export default function FunctionMapNodeDetailSidebar({ onClose }: Props) {
  const { ts } = useI18n()
  const map = useContext(FunctionMapContext)
  const storeSelectedNodeId = useWorkbenchStore((s) => s.selectedNodeId)
  const selectedNodeId = map?.selectedNodeId ?? storeSelectedNodeId
  const clearSelection = useWorkbenchStore((s) => s.clearSelection)
  const durableGraph = useWorkbenchStore((s) => s.graph)
  const settingsOpen = useWorkbenchStore((s) => s.settingsOpen)
  const liveGraphFocusTaskId = useWorkbenchStore((s) => s.liveGraphFocusTaskId)
  const liveGraphFocusRunId = useWorkbenchStore((s) => s.liveGraphFocusRunId)
  const mapComposerOpen = useMapNodeComposerStore((s) => s.open)
  const mapComposerCollapsed = useMapNodeComposerStore((s) => s.collapsed)
  const collapseMapComposer = useMapNodeComposerStore((s) => s.collapse)
  const closeMapComposer = useMapNodeComposerStore((s) => s.close)

  const node =
    map && selectedNodeId
      ? map.nodes.find((candidate) => candidate.id === selectedNodeId) ??
        map.graphNodes.find((candidate) => candidate.id === selectedNodeId) ??
        null
      : null

  const understanding = useMemo(() => {
    if (!map || !node) return null
    return buildNodeUnderstanding({
      node,
      layerNodes: map.nodes,
      layerEdges: map.edges,
      fileIndex: map.fileIndex,
      fileRelations: map.fileRelations,
      durableGraph,
    })
  }, [durableGraph, map, node])

  const chipTokens = useMemo(() => {
    if (!understanding) return new Set<string>()
    return new Set(
      [
        understanding.stereotype,
        understanding.fileType ? ts(`map.fileTypes.${understanding.fileType}`) : undefined,
        understanding.fileType,
      ]
        .filter((value): value is string => Boolean(value))
        .map((value) => value.trim().toLowerCase()),
    )
  }, [ts, understanding])

  const metaLine = node
    ? [...new Set(
        [node.elementType, node.level, node.technology]
          .filter((value): value is string => Boolean(value))
          .filter((value) => !chipTokens.has(value.trim().toLowerCase())),
      )].join(' · ')
    : ''

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || event.defaultPrevented) return
      if (isTypingTarget(event.target)) return
      if (settingsOpen || hasOpenOverlay()) return
      if (liveGraphFocusTaskId || liveGraphFocusRunId) return
      if (mapComposerOpen && !mapComposerCollapsed) {
        event.preventDefault()
        collapseMapComposer()
        return
      }
      if (selectedNodeId) {
        event.preventDefault()
        closeMapComposer()
        clearSelection()
        return
      }
      if (onClose) {
        event.preventDefault()
        onClose()
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [
    clearSelection,
    closeMapComposer,
    collapseMapComposer,
    liveGraphFocusRunId,
    liveGraphFocusTaskId,
    mapComposerCollapsed,
    mapComposerOpen,
    onClose,
    selectedNodeId,
    settingsOpen,
  ])

  const closeButton = onClose ? (
    <button
      type="button"
      className={`${styles.close} tech-focus`}
      onClick={onClose}
      aria-label={ts('common.close')}
    >
      <X size={16} aria-hidden />
    </button>
  ) : null

  if (!map) {
    return (
      <div className={styles.host} data-testid="function-map-inspector" data-inspector-mode="empty">
        <header className={styles.header}>
          <div className={styles.heading}>
            <h2 className={styles.mapTitle}>{ts('centerTabs.functionMap')}</h2>
          </div>
          {closeButton}
        </header>
        <div className={styles.empty} role="status">
          <MousePointerClick size={16} className={styles.emptyIcon} aria-hidden />
          <p className={styles.emptyTitle}>{ts('map.c4Detail.emptyGraph')}</p>
        </div>
      </div>
    )
  }

  if (!node) {
    const levelLabel = ts(`map.levels.${map.architectureLevel}`)
    return (
      <div className={styles.host} data-testid="function-map-inspector" data-inspector-mode="map">
        <header className={styles.header}>
          <div className={styles.heading}>
            <h2 className={styles.mapTitle}>{ts('centerTabs.functionMap')}</h2>
            <p className={styles.meta}>{levelLabel}</p>
          </div>
          {closeButton}
        </header>
        <div className={styles.mapOverview}>
          <dl className={styles.stats}>
            <div className={styles.stat}>
              <dt>{ts('map.c4Detail.overviewNodes')}</dt>
              <dd>{map.nodes.length}</dd>
            </div>
            <div className={styles.stat}>
              <dt>{ts('map.c4Detail.overviewRelations')}</dt>
              <dd>{map.edges.length}</dd>
            </div>
            <div className={styles.stat}>
              <dt>{ts('map.c4Detail.overviewFiles')}</dt>
              <dd>{map.fileIndex.length}</dd>
            </div>
          </dl>
          <p className={styles.hint}>{ts('map.c4Detail.emptySelection')}</p>
        </div>
      </div>
    )
  }

  return (
    <div className={styles.host} data-testid="function-map-inspector" data-inspector-mode="node">
      <header className={styles.header}>
        <div className={styles.heading}>
          <h2 className={styles.nodeTitle}>{inspectorNodeTitle(node)}</h2>
          {metaLine ? <p className={styles.meta}>{metaLine}</p> : null}
          {understanding?.stereotype || understanding?.fileType ? (
            <div className={styles.chips}>
              {understanding.stereotype ? (
                <Chip asButton={false}>{understanding.stereotype}</Chip>
              ) : null}
              {understanding.fileType ? (
                <Chip asButton={false}>{ts(`map.fileTypes.${understanding.fileType}`)}</Chip>
              ) : null}
            </div>
          ) : null}
        </div>
        {closeButton}
      </header>
      <C4NodeDetailDrawer
        layout="sidebar"
        node={node}
        layerNodes={map.nodes}
        layerEdges={map.edges}
        fileIndex={map.fileIndex}
        fileRelations={map.fileRelations}
        durableGraph={durableGraph}
      />
    </div>
  )
}
