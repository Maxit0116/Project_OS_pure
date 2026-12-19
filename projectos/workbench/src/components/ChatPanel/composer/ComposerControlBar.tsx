import { useEffect, useRef, useState } from 'react'
import { Route } from 'lucide-react'
import type { AgentDefinition } from '@contracts/index'
import { useWorkbenchStore, type ChatMode } from '../../../state/workbenchStore'
import { useI18n } from '../../../i18n'
import Chip from '../../ui/Chip'
import { VoiceInputDock } from '../VoiceInputControls'
import ComposerModeSwitch from './ComposerModeSwitch'
import ComposerModelThinkingMenu from './ComposerModelThinkingMenu'
import ComposerSendStopButton from './ComposerSendStopButton'
import ContextUsageRing from './ContextUsageRing'
import type { ContextUsageMetrics } from './contextUsageMetrics'
import styles from './ComposerControlBar.module.css'

interface VoiceInputDockProps {
  isRecording: boolean
  isTranscribing: boolean
  busyLabel?: string
  inline?: boolean
  labels: {
    start: string
    stop: string
    recording: string
  }
  micDisabled?: boolean
  isSupported: boolean
  onMicToggle: () => void
}

interface ComposerControlBarProps {
  chatMode: ChatMode
  onChatModeChange: (mode: ChatMode) => void
  submitDisabled: boolean
  /** When true, show Stop instead of (or beside) Send. */
  stopVisible?: boolean
  onStop?: () => void
  voice: VoiceInputDockProps
  usageMetrics: ContextUsageMetrics
  usageOpen: boolean
  onUsageToggle: () => void
  /**
   * Smart session route — match prompt to a session before the user sends.
   * When `routeVisible`, the chip stays in the function bar (Settings master switch).
   */
  routeVisible?: boolean
  routeDisabled?: boolean
  routeBusy?: boolean
  routeTitle?: string
  onRoute?: () => void
}

export default function ComposerControlBar({
  chatMode,
  onChatModeChange,
  submitDisabled,
  stopVisible = false,
  onStop,
  voice,
  usageMetrics,
  usageOpen,
  onUsageToggle,
  routeVisible = false,
  routeDisabled = true,
  routeBusy = false,
  routeTitle,
  onRoute,
}: ComposerControlBarProps) {
  const settings = useWorkbenchStore((s) => s.settings)
  const modelSelectionPending = useWorkbenchStore((s) => s.modelSelectionPending)
  const selectedModelProfileId = useWorkbenchStore((s) => s.selectedModelProfileId)
  const selectChatModel = useWorkbenchStore((s) => s.selectChatModel)
  const setThinkingDepth = useWorkbenchStore((s) => s.setThinkingDepth)
  const setSettingsOpen = useWorkbenchStore((s) => s.setSettingsOpen)
  const client = useWorkbenchStore((s) => s.client)
  const project = useWorkbenchStore((s) => s.project)
  const activeAgentDefinitionId = useWorkbenchStore((s) => s.activeAgentDefinitionId)
  const activeAgentDisplayName = useWorkbenchStore((s) => s.activeAgentDisplayName)
  const createAgentComposerActive = useWorkbenchStore((s) => s.createAgentComposerActive)
  const setActiveAgentDefinitionId = useWorkbenchStore((s) => s.setActiveAgentDefinitionId)
  const beginCreateAgentComposer = useWorkbenchStore((s) => s.beginCreateAgentComposer)
  const exportCapabilityPack = useWorkbenchStore((s) => s.exportCapabilityPack)
  const pushToast = useWorkbenchStore((s) => s.pushToast)
  const composerPin = useWorkbenchStore((s) => s.composerPin)
  const setComposerPin = useWorkbenchStore((s) => s.setComposerPin)
  // Registered agent runtimes (empty in a production build): an Agent request may run on one of them
  // instead of a model profile.
  const executorOptions = useWorkbenchStore((s) => s.executorOptions)
  const selectedRuntimeId = useWorkbenchStore((s) => s.selectedRuntimeId)
  const loadExecutorOptions = useWorkbenchStore((s) => s.loadExecutorOptions)
  const selectRuntimeExecutor = useWorkbenchStore((s) => s.selectRuntimeExecutor)
  const { ts } = useI18n()

  const [workforceAgents, setWorkforceAgents] = useState<AgentDefinition[]>([])
  const [agentsLoading, setAgentsLoading] = useState(false)
  const [agentsLoaded, setAgentsLoaded] = useState(false)
  const barRef = useRef<HTMLDivElement>(null)
  const projectId = project?.projectId

  useEffect(() => {
    void loadExecutorOptions()
  }, [projectId, loadExecutorOptions])

  const loadWorkforceAgents = () => {
    if (!client?.listWorkforceAgents || !project || agentsLoaded || agentsLoading) return
    setAgentsLoading(true)
    void client
      .listWorkforceAgents({ projectId: project.projectId })
      .then((result) => {
        setWorkforceAgents(result.agents)
        setAgentsLoaded(true)
      })
      .catch(() => {
        setWorkforceAgents([])
        setAgentsLoaded(true)
      })
      .finally(() => {
        setAgentsLoading(false)
      })
  }

  const thinkingDepth = settings?.execution.thinkingDepth ?? 'medium'
  const modelProfiles = settings?.modelProfiles ?? []
  const presentationMode = settings?.presentationMode ?? false

  return (
    <div className={styles.footer} ref={barRef}>
      <div className={styles.leftCluster}>
        <ComposerModeSwitch
          mode={chatMode}
          agentDefinitionId={activeAgentDefinitionId}
          agentDisplayName={activeAgentDisplayName}
          createAgentActive={createAgentComposerActive}
          composerPin={composerPin}
          onComposerPinChange={setComposerPin}
          showCreateAgent
          showExportAgent
          agents={workforceAgents}
          agentsLoading={agentsLoading}
          onAgentFlyoutOpen={loadWorkforceAgents}
          onModeChange={(next) => onChatModeChange(next as ChatMode)}
          onSelectGeneralAgent={() => setActiveAgentDefinitionId(null)}
          onSelectAgent={(definitionId, displayName) => {
            setActiveAgentDefinitionId(definitionId, displayName)
          }}
          onCreateAgent={() => beginCreateAgentComposer('chat')}
          onExportAgent={(definitionId) => {
            void (async () => {
              const pack = await exportCapabilityPack({
                kind: 'agent',
                definitionId,
              })
              if (!pack) {
                pushToast({
                  type: 'warning',
                  message: ts('workforce.exportAgentFailed'),
                })
                return
              }
              try {
                await navigator.clipboard.writeText(pack.packJson)
                pushToast({
                  type: 'success',
                  message: ts('workforce.exportAgentCopied'),
                })
              } catch {
                pushToast({
                  type: 'warning',
                  message: ts('workforce.exportAgentFailed'),
                })
              }
            })()
          }}
        />

        <ComposerModelThinkingMenu
          modelProfiles={modelProfiles}
          selectedModelProfileId={selectedModelProfileId}
          thinkingDepth={thinkingDepth}
          presentationMode={presentationMode}
          onSelectModel={(profileId) => {
            selectRuntimeExecutor(null)
            return selectChatModel(profileId)
          }}
          modelSelectionPending={modelSelectionPending}
          runtimes={chatMode === 'change' ? executorOptions : []}
          selectedRuntimeId={chatMode === 'change' ? selectedRuntimeId : null}
          onSelectRuntime={selectRuntimeExecutor}
          onSelectThinkingDepth={(depth) => {
            void setThinkingDepth(depth)
          }}
          onConfigureModels={() => setSettingsOpen(true)}
        />

        {routeVisible ? (
          <Chip
            active={!routeDisabled && !routeBusy && !modelSelectionPending && Boolean(onRoute)}
            className={styles.routeChip}
            disabled={routeDisabled || routeBusy || modelSelectionPending || !onRoute}
            aria-label={ts('chat.sessionRoute.button')}
            title={
              routeBusy
                ? ts('chat.sessionRoute.matching')
                : modelSelectionPending
                  ? ts('chat.sessionRoute.disabledModelPending')
                  : (routeTitle ?? ts('chat.sessionRoute.buttonTitle'))
            }
            onClick={() => onRoute?.()}
          >
            <span className={styles.chipMode}>
              <Route size={14} strokeWidth={2.25} className={styles.routeChipIcon} aria-hidden />
              <span className={styles.routeChipLabel}>
                {routeBusy ? ts('chat.sessionRoute.matching') : ts('chat.sessionRoute.button')}
              </span>
            </span>
          </Chip>
        ) : null}
      </div>

      <div className={styles.rightCluster}>
        <ContextUsageRing
          metrics={usageMetrics}
          active={usageOpen}
          onClick={onUsageToggle}
          label={ts('context.usageRingLabel', { percent: usageMetrics.percentFull })}
        />
        <VoiceInputDock {...voice} inline />
        <ComposerSendStopButton
          stopVisible={stopVisible}
          onStop={onStop}
          sendDisabled={submitDisabled || modelSelectionPending}
          submitType="submit"
        />
      </div>
    </div>
  )
}
