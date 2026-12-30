import { useWorkbenchStore } from '../state/workbenchStore'
import { useI18n } from '../i18n'
import FunctionMap from '../components/FunctionMap/FunctionMap'
import MapChromeAnchor from '../components/FunctionMap/MapChromeAnchor'
import DiffReviewPanel from '../components/DiffReview/DiffReviewPanel'
import CodeEditorWorkspace from '../components/CodeEditor/CodeEditorWorkspace'
import { hasOpenEditorFiles } from '../components/CodeEditor/editorPaneHelpers'
import LoopGraphOverlay from '../components/LoopGraph/LoopGraphOverlay'
import SessionGraphOverlay from '../components/SessionGraph/SessionGraphOverlay'
import SpatialCapturesPanel from '../components/SpatialCaptures/SpatialCapturesPanel'
import TabBar from '../components/ui/TabBar'
import EmptyState from '../components/ui/EmptyState'
import { Code2 } from 'lucide-react'
import styles from './CenterPanel.module.css'

interface Props {
  mapBleed?: boolean
}

export default function CenterPanel({ mapBleed }: Props) {
  const centerTab = useWorkbenchStore((s) => s.centerTab)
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
  const { ts } = useI18n()

  const hasEditorFiles = hasOpenEditorFiles(editorPanes)

  const codeSubTabs = [
    { id: 'editor', label: ts('codeSubTabs.editor') },
    { id: 'diff', label: ts('codeSubTabs.diff') },
  ]

  const mapBleedActive = mapBleed && centerTab === 'function-map'
  const showOrganization = centerTab === 'organization'
  const showSessions = centerTab === 'sessions'
  const showStandard = !showOrganization && !showSessions

  return (
    <section className={`${styles.panel} ${mapBleedActive ? styles.mapBleed : ''}`}>
      {/*
        Temporary mounts. Organization embeds the existing Loop graph until the
        organization view (departments, work groups, supervisors) lands in this
        slot. Sessions embeds the existing Session graph. Both stay mounted so
        canvas state survives tab switches. Do not move the Browser sidebar here.
      */}
      <div
        className={showOrganization ? styles.tabPane : styles.slotHidden}
        data-center-tab-slot="organization"
        data-prompt-surface="organization"
        aria-hidden={!showOrganization}
      >
        <LoopGraphOverlay />
      </div>
      <div
        className={showSessions ? styles.tabPane : styles.slotHidden}
        data-center-tab-slot="sessions"
        data-prompt-surface="sessions"
        aria-hidden={!showSessions}
      >
        <SessionGraphOverlay />
      </div>

      {showStandard && (
        <div className={`${styles.body} tab-content-fade`} key={centerTab}>
          {centerTab === 'function-map' && graph && (
            <div className={styles.tabPane} data-tour="function-map" data-prompt-surface="function-map">
              {mapBleedActive ? (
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
              )}
            </div>
          )}
          {(centerTab === 'code' || hasEditorFiles) && (
            <div
              className={`${styles.codePanel} ${
                centerTab === 'code' ? styles.tabPane : styles.codePanelHidden
              }`}
              data-prompt-surface="code"
            >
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
                  onApply={() => void applyCurrentDiff(diffUnmetRequirements.length > 0 ? { anyway: true } : undefined)}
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
          )}
          {centerTab === 'spatial-captures' && (
            <div className={styles.tabPane} data-tour="spatial-captures" data-prompt-surface="spatial-captures">
              <SpatialCapturesPanel />
            </div>
          )}
        </div>
      )}
    </section>
  )
}
