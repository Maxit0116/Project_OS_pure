import { useCallback, useEffect, useState, type ReactNode } from 'react'
import { useWorkbenchStore } from '../state/workbenchStore'
import {
  isPersistentCenterTab,
  type CenterTab,
} from '../state/centerTabs'
import { useI18n } from '../i18n'
import FunctionMap from '../components/FunctionMap/FunctionMap'
import MapChromeAnchor from '../components/FunctionMap/MapChromeAnchor'
import DiffReviewPanel from '../components/DiffReview/DiffReviewPanel'
import CodeEditorWorkspace from '../components/CodeEditor/CodeEditorWorkspace'
import { hasOpenEditorFiles } from '../components/CodeEditor/editorPaneHelpers'
import LoopGraphOverlay from '../components/LoopGraph/LoopGraphOverlay'
import OrganizationV2Canvas from '../components/OrganizationV2/OrganizationV2Canvas'
import SessionGraphOverlay from '../components/SessionGraph/SessionGraphOverlay'
import SpatialCapturesPanel from '../components/SpatialCaptures/SpatialCapturesPanel'
import SpatialCaptureOverlay from '../components/SpatialCaptures/SpatialCaptureOverlay'
import BrowserOverlay from '../components/Browser/BrowserOverlay'
import AgentFlowOverlay from '../components/AgentFlow/AgentFlowOverlay'
import DiagramGraphOverlay from '../components/DiagramGraph/DiagramGraphOverlay'
import GithubGraphOverlay from '../components/GithubGraph/GithubGraphOverlay'
import ReminderGraphOverlay from '../components/ReminderGraph/ReminderGraphOverlay'
import MarketplaceOverlay from '../components/Marketplace/MarketplaceOverlay'
import SettingsPanel from '../components/Settings/SettingsPanel'
import TabBar from '../components/ui/TabBar'
import EmptyState from '../components/ui/EmptyState'
import { Code2 } from 'lucide-react'
import { useSpatialCaptureStore } from '../state/spatialCaptureStore'
import { setPersistentPanelVisibility } from './persistentPanelInert'
import styles from './CenterPanel.module.css'

interface Props {
  mapBleed?: boolean
}

function PersistentTabSlot({
  tab,
  active,
  open,
  children,
}: {
  tab: CenterTab
  active: boolean
  open: boolean
  children: ReactNode
}) {
  const [everOpened, setEverOpened] = useState(open && isPersistentCenterTab(tab))

  useEffect(() => {
    if (open) setEverOpened(true)
  }, [open])

  // Unmount when a persistent tab is closed (not merely inactive).
  useEffect(() => {
    if (!open && everOpened && isPersistentCenterTab(tab)) {
      setEverOpened(false)
    }
  }, [open, everOpened, tab])

  const hostRef = useCallback(
    (element: HTMLDivElement | null) => {
      setPersistentPanelVisibility(element, active)
    },
    [active],
  )

  if (!everOpened && !open) return null

  return (
    <div
      ref={hostRef}
      className={active ? styles.tabPane : styles.slotHidden}
      data-center-tab-slot={tab}
      data-prompt-surface={tab}
      aria-hidden={!active}
    >
      {children}
    </div>
  )
}

export default function CenterPanel({ mapBleed }: Props) {
  const centerTab = useWorkbenchStore((s) => s.centerTab)
  const openCenterTabs = useWorkbenchStore((s) => s.openCenterTabs)
  const codeSubTab = useWorkbenchStore((s) => s.codeSubTab)
  const setCodeSubTab = useWorkbenchStore((s) => s.setCodeSubTab)
  const graph = useWorkbenchStore((s) => s.graph)
  const selectedNodeId = useWorkbenchStore((s) => s.selectedNodeId)
  const selectNode = useWorkbenchStore((s) => s.selectNode)
  const selectFile = useWorkbenchStore((s) => s.selectFile)
  const clearSelection = useWorkbenchStore((s) => s.clearSelection)
  const mapContent = useWorkbenchStore((s) => s.mapContent)
  const generatedDiff = useWorkbenchStore((s) => s.generatedDiff)
  const applyResult = useWorkbenchStore((s) => s.applyResult)
  const diffReviewOnlyReason = useWorkbenchStore((s) => s.diffReviewOnlyReason)
  const diffUnmetRequirements = useWorkbenchStore((s) => s.diffUnmetRequirements)
  const applyCurrentDiff = useWorkbenchStore((s) => s.applyCurrentDiff)
  const verificationResult = useWorkbenchStore((s) => s.verificationResult)
  const verificationCommandApproval = useWorkbenchStore((s) => s.verificationCommandApproval)
  const verificationLoading = useWorkbenchStore((s) => s.verificationLoading)
  const undoLoading = useWorkbenchStore((s) => s.undoLoading)
  const runCurrentVerification = useWorkbenchStore((s) => s.runCurrentVerification)
  const approveAndRunCurrentVerification = useWorkbenchStore(
    (s) => s.approveAndRunCurrentVerification,
  )
  const undoCurrentApply = useWorkbenchStore((s) => s.undoCurrentApply)
  const selectedFilePath = useWorkbenchStore((s) => s.selectedFilePath)
  const editorPanes = useWorkbenchStore((s) => s.editorPanes)
  const activeCapture = useSpatialCaptureStore((s) => s.activeSession)
  const { ts } = useI18n()

  const hasEditorFiles = hasOpenEditorFiles(editorPanes)
  const isOpen = (tab: CenterTab) => openCenterTabs.includes(tab)
  const isActive = (tab: CenterTab) => centerTab === tab

  const codeSubTabs = [
    { id: 'editor', label: ts('codeSubTabs.editor') },
    { id: 'diff', label: ts('codeSubTabs.diff') },
  ]

  const mapBleedActive = mapBleed && centerTab === 'function-map'

  return (
    <section className={`${styles.panel} ${mapBleedActive ? styles.mapBleed : ''}`}>
      <div className={styles.body}>
        <PersistentTabSlot
          tab="function-map"
          active={isActive('function-map')}
          open={isOpen('function-map')}
        >
          {graph ? (
            mapBleedActive ? (
              <MapChromeAnchor />
            ) : (
              <FunctionMap
                nodes={graph.nodes}
                edges={graph.edges}
                fileIndex={graph.fileIndex}
                fileRelations={graph.fileRelations}
                architecture={graph.architecture}
                architectureViews={graph.views}
                projectName={graph.projectName}
                mapContent={mapContent}
                selectedNodeId={selectedNodeId}
                selectedFilePath={selectedFilePath}
                onSelectNode={selectNode}
                onSelectFile={selectFile}
                onClearSelection={clearSelection}
              />
            )
          ) : null}
        </PersistentTabSlot>

        <PersistentTabSlot tab="code" active={isActive('code')} open={isOpen('code') || hasEditorFiles}>
          <div className={styles.codePanel} data-prompt-surface="code">
            {generatedDiff && (
              <TabBar
                tabs={codeSubTabs}
                activeId={codeSubTab}
                onChange={(id) => setCodeSubTab(id as typeof codeSubTab)}
                size="sm"
              />
            )}
            {codeSubTab === 'diff' && generatedDiff ? (
              <DiffReviewPanel
                diff={generatedDiff}
                applyResult={applyResult}
                verificationResult={verificationResult}
                verificationCommandApproval={verificationCommandApproval}
                verificationLoading={verificationLoading}
                undoLoading={undoLoading}
                reviewOnlyReason={diffReviewOnlyReason}
                unmetRequirements={diffUnmetRequirements}
                onApply={() =>
                  void applyCurrentDiff(
                    diffUnmetRequirements.length > 0 ? { anyway: true } : undefined,
                  )
                }
                onVerify={() => void runCurrentVerification()}
                onApproveVerification={() => void approveAndRunCurrentVerification()}
                onUndo={() => void undoCurrentApply()}
              />
            ) : hasEditorFiles ? (
              <CodeEditorWorkspace />
            ) : (
              <EmptyState
                icon={<Code2 size={16} />}
                title={ts('code.emptyTitle')}
                description={ts('code.emptyDesc')}
              />
            )}
          </div>
        </PersistentTabSlot>

        <PersistentTabSlot
          tab="organization"
          active={isActive('organization')}
          open={isOpen('organization')}
        >
          <OrganizationV2Canvas />
        </PersistentTabSlot>

        <PersistentTabSlot tab="loops" active={isActive('loops')} open={isOpen('loops')}>
          <LoopGraphOverlay />
        </PersistentTabSlot>

        <PersistentTabSlot
          tab="sessions"
          active={isActive('sessions')}
          open={isOpen('sessions')}
        >
          <SessionGraphOverlay />
        </PersistentTabSlot>

        <PersistentTabSlot
          tab="browser"
          active={isActive('browser')}
          open={isOpen('browser')}
        >
          <BrowserOverlay />
        </PersistentTabSlot>

        <PersistentTabSlot
          tab="agent-flow"
          active={isActive('agent-flow')}
          open={isOpen('agent-flow')}
        >
          <AgentFlowOverlay />
        </PersistentTabSlot>

        {/* Ephemeral tabs — mount only while active */}
        {isActive('spatial-captures') ? (
          <div
            className={styles.tabPane}
            data-center-tab-slot="spatial-captures"
            data-prompt-surface="spatial-captures"
          >
            {activeCapture ? <SpatialCaptureOverlay /> : <SpatialCapturesPanel />}
          </div>
        ) : null}

        {isActive('diagram-graph') ? (
          <div
            className={styles.tabPane}
            data-center-tab-slot="diagram-graph"
            data-prompt-surface="diagram"
          >
            <DiagramGraphOverlay />
          </div>
        ) : null}

        {isActive('github-graph') ? (
          <div
            className={styles.tabPane}
            data-center-tab-slot="github-graph"
            data-prompt-surface="github"
          >
            <GithubGraphOverlay />
          </div>
        ) : null}

        {isActive('reminder-graph') ? (
          <div
            className={styles.tabPane}
            data-center-tab-slot="reminder-graph"
            data-prompt-surface="reminder"
          >
            <ReminderGraphOverlay />
          </div>
        ) : null}

        {isActive('marketplace') ? (
          <div
            className={styles.tabPane}
            data-center-tab-slot="marketplace"
            data-prompt-surface="marketplace"
          >
            <MarketplaceOverlay />
          </div>
        ) : null}

        {isActive('settings') ? (
          <div
            className={styles.tabPane}
            data-center-tab-slot="settings"
            data-prompt-surface="settings"
          >
            <SettingsPanel />
          </div>
        ) : null}
      </div>
    </section>
  )
}
