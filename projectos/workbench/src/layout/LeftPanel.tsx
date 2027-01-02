import { type AnimationEvent, useCallback, useEffect, useRef } from 'react'
import { useWorkbenchStore } from '../state/workbenchStore'
import { useI18n } from '../i18n'
import SemanticFileTree from '../components/SemanticFileTree/SemanticFileTree'
import DirectoryTree from '../components/SemanticFileTree/DirectoryTree'
import CaptureMiscSidebar from '../components/SpatialCaptures/CaptureMiscSidebar'
import FunctionMapNodeDetailSidebar from '../components/FunctionMap/FunctionMapNodeDetailSidebar'
import LiveGraphAgentsHud from '../components/FunctionMap/LiveGraphAgentsHud'
import { registerSessionsWorkingRailHost } from '../components/SessionGraph/sessionsWorkingRailHost'
import { registerOrganizationLoopRailHost } from '../components/LoopGraph/organizationLoopRailHost'
import OrganizationV2Rail from '../components/OrganizationV2/OrganizationV2Rail'
import TabBar from '../components/ui/TabBar'
import Button from '../components/ui/Button'
import { GlassPanelShell } from '../components/Glass'
import LeftSidebarSection from '../components/LeftSidebar/LeftSidebarSection'
import OutlinePanel from '../components/LeftSidebar/OutlinePanel'
import TimelinePanel from '../components/LeftSidebar/TimelinePanel'
import { getActiveEditorFilePath } from '../components/CodeEditor/editorPaneHelpers'
import type { PanelMotionPhase } from '../hooks/usePanelPresence'
import { centerTabHasLeftSidebar } from '../state/centerTabs'
import styles from './LeftPanel.module.css'

interface Props {
  graphBleed?: boolean
  drawer?: boolean
  /** Drawer slide runs on the WorkbenchSidePanels shell (semantic tree). */
  shellMotion?: boolean
  motionPhase?: PanelMotionPhase
  onMotionEnd?: (event: AnimationEvent<HTMLElement>) => void
  onClose?: () => void
}

export default function LeftPanel({
  graphBleed,
  drawer,
  shellMotion,
  motionPhase,
  onMotionEnd,
  onClose,
}: Props) {
  const panelRef = useRef<HTMLElement>(null)
  const treeViewMode = useWorkbenchStore((s) => s.treeViewMode)
  const setTreeViewMode = useWorkbenchStore((s) => s.setTreeViewMode)
  const centerTab = useWorkbenchStore((s) => s.centerTab)
  const editorPanes = useWorkbenchStore((s) => s.editorPanes)
  const focusedEditorPaneId = useWorkbenchStore((s) => s.focusedEditorPaneId)
  const editorSplitDirection = useWorkbenchStore((s) => s.editorSplitDirection)
  const outlineExpanded = useWorkbenchStore((s) => s.outlineExpanded)
  const timelineExpanded = useWorkbenchStore((s) => s.timelineExpanded)
  const setOutlineExpanded = useWorkbenchStore((s) => s.setOutlineExpanded)
  const setTimelineExpanded = useWorkbenchStore((s) => s.setTimelineExpanded)
  const { ts } = useI18n()

  const activeEditorFile = getActiveEditorFilePath({
    editorPanes,
    focusedEditorPaneId,
    editorSplitDirection,
  })
  const showCaptureMisc = centerTab === 'spatial-captures'
  const showMapNodeDetail = centerTab === 'function-map'
  const showSessionsRail = centerTab === 'sessions'
  const showLoopsRail = centerTab === 'loops'
  const showOrganizationRail = centerTab === 'organization'
  const leftSidebarAvailable = centerTabHasLeftSidebar(centerTab)

  const sessionsRailHostRef = useCallback((node: HTMLDivElement | null) => {
    registerSessionsWorkingRailHost(node)
  }, [])

  const loopsRailHostRef = useCallback((node: HTMLDivElement | null) => {
    registerOrganizationLoopRailHost(node)
  }, [])

  useEffect(() => {
    if (motionPhase === 'enter') {
      panelRef.current?.style.removeProperty('visibility')
    }
  }, [motionPhase])

  useEffect(() => {
    if (!showSessionsRail) {
      registerSessionsWorkingRailHost(null)
    }
  }, [showSessionsRail])

  useEffect(() => {
    if (!showLoopsRail) {
      registerOrganizationLoopRailHost(null)
    }
  }, [showLoopsRail])

  // Tabs without a left rail must never paint the fake "语义文件树" fallback,
  // including during exit animations or direct renders outside AppShell gating.
  if (!leftSidebarAvailable) {
    return null
  }

  const tabs = [
    { id: 'semantic', label: ts('tree.semantic') },
    { id: 'directory', label: ts('tree.directory') },
  ]

  const frostClass = graphBleed ? '' : drawer ? 'glass-panel-edge-right-drawer' : 'glass-panel-edge-right'
  const motionClass =
    drawer && !shellMotion
      ? motionPhase === 'exit'
        ? styles.drawerExit
        : motionPhase === 'enter'
          ? styles.drawerEnter
          : ''
      : drawer
        ? ''
        : 'glass-slide-left'

  const zone = showCaptureMisc
    ? 'capture-misc'
    : showMapNodeDetail
      ? 'map-node-detail'
      : showSessionsRail
        ? 'sessions-rail'
        : showLoopsRail
          ? 'loops-rail'
          : showOrganizationRail
            ? 'organization-rail'
            : 'file-tree'

  const panel = (
    <aside
      ref={panelRef}
      className={`${styles.panel} ${graphBleed ? styles.panelBleed : frostClass} ${motionClass}`}
      data-zone={zone}
      data-prompt-surface="left"
      onAnimationEnd={shellMotion ? undefined : onMotionEnd}
    >
      <div className={styles.inner}>
        {showCaptureMisc ? (
          <>
            <div className={styles.header}>
              <div className={styles.headerTop}>
                <span className={styles.title}>{ts('spatialCaptures.miscTitle')}</span>
                {drawer && onClose && (
                  <Button variant="ghost" size="sm" onClick={onClose} aria-label={ts('common.close')}>
                    ×
                  </Button>
                )}
              </div>
            </div>
            <div className={styles.body}>
              <CaptureMiscSidebar />
            </div>
          </>
        ) : showMapNodeDetail ? (
          <div className={styles.body}>
            <FunctionMapNodeDetailSidebar onClose={drawer ? onClose : undefined} />
            <div className={styles.codeSections}>
              <LiveGraphAgentsHud />
            </div>
          </div>
        ) : showSessionsRail ? (
          <>
            <div className={styles.header}>
              <div className={styles.headerTop}>
                <span className={styles.title}>{ts('chat.sessionGraph.workingRail')}</span>
                {drawer && onClose && (
                  <Button variant="ghost" size="sm" onClick={onClose} aria-label={ts('common.close')}>
                    ×
                  </Button>
                )}
              </div>
            </div>
            <div className={styles.body}>
              <div
                ref={sessionsRailHostRef}
                className={styles.graphRailHost}
                data-sessions-working-rail-host=""
              />
            </div>
          </>
        ) : showLoopsRail ? (
          <>
            <div className={styles.header}>
              <div className={styles.headerTop}>
                <span className={styles.title}>{ts('chat.loopGraph.workingRail')}</span>
                {drawer && onClose && (
                  <Button variant="ghost" size="sm" onClick={onClose} aria-label={ts('common.close')}>
                    ×
                  </Button>
                )}
              </div>
            </div>
            <div className={styles.body}>
              <div
                ref={loopsRailHostRef}
                className={styles.graphRailHost}
                data-organization-loop-rail-host=""
                data-loops-rail-host=""
              />
            </div>
          </>
        ) : showOrganizationRail ? (
          <>
            <div className={styles.header}>
              <div className={styles.headerTop}>
                <span className={styles.title}>{ts('organizationV2.railTitle')}</span>
                {drawer && onClose && (
                  <Button variant="ghost" size="sm" onClick={onClose} aria-label={ts('common.close')}>
                    ×
                  </Button>
                )}
              </div>
            </div>
            <div className={styles.body}>
              <div className={styles.graphRailHost} data-organization-v2-rail-host="">
                {/* Thin pod list is rendered by OrganizationV2Canvas via portal in Wave 2;
                    Wave 1 mounts a lightweight roster strip from the canvas store. */}
                <OrganizationV2Rail />
              </div>
            </div>
          </>
        ) : (
          <>
            <div className={styles.header}>
              <div className={styles.headerTop}>
                <span className={styles.title}>{ts('tree.title')}</span>
                {drawer && onClose && (
                  <Button variant="ghost" size="sm" onClick={onClose} aria-label={ts('common.close')}>
                    ×
                  </Button>
                )}
              </div>
              <TabBar
                tabs={tabs}
                activeId={treeViewMode}
                onChange={(id) => setTreeViewMode(id as 'semantic' | 'directory')}
                size="sm"
                chrome="nested"
              />
            </div>
            <div className={styles.body}>
              <div className={styles.treeLayout}>
                {treeViewMode === 'semantic' ? <SemanticFileTree /> : <DirectoryTree />}
              </div>
              <div className={styles.codeSections}>
                <LeftSidebarSection
                  title={ts('outline.title')}
                  expanded={outlineExpanded}
                  onToggle={() => setOutlineExpanded(!outlineExpanded)}
                >
                  <OutlinePanel filePath={activeEditorFile} />
                </LeftSidebarSection>
                <LeftSidebarSection
                  title={ts('timeline.title')}
                  expanded={timelineExpanded}
                  onToggle={() => setTimelineExpanded(!timelineExpanded)}
                >
                  <TimelinePanel filePath={activeEditorFile} />
                </LeftSidebarSection>
              </div>
            </div>
          </>
        )}
      </div>
    </aside>
  )

  if (!graphBleed) {
    return panel
  }

  return (
    <GlassPanelShell active edge="right" className={styles.shell} zoneInteractive>
      {panel}
    </GlassPanelShell>
  )
}
