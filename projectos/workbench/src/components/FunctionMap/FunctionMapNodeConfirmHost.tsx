import { useState } from 'react'
import type {
  ImplementationPlan,
  PromptRefinement,
  RequestIntent,
  RunDecision,
} from '@contracts/index'
import { emptyComposerDraft, modelProfileLabel } from '@contracts/index'
import { useI18n } from '../../i18n'
import { useMapNodeComposerStore } from '../../state/mapNodeComposerStore'
import { useWorkbenchStore } from '../../state/workbenchStore'
import PendingRunDecisions from '../ChatPanel/PendingRunDecisions'
import PlanReviewCard from '../ChatPanel/PlanReviewCard'
import PromptRefinementCard from '../ChatPanel/PromptRefinementCard'
import RequestIntentCard from '../ChatPanel/RequestIntentCard'
import RoutingConfirmCard from '../ChatPanel/RoutingConfirmCard'
import Button from '../ui/Button'
import styles from './FunctionMapNodeConfirmHost.module.css'

function restoreChatDraft(run: () => void): void {
  const workbench = useWorkbenchStore.getState()
  const chatDraft = workbench.composerDraft
  run()
  workbench.setComposerDraft(chatDraft)
}

export interface FunctionMapNodeConfirmHostViewProps {
  pendingRoutingConfirm: boolean
  pendingIntent: RequestIntent | null
  pendingRefinement: PromptRefinement | null
  refinementConfirmed: boolean
  pendingPlan: ImplementationPlan | null
  planConfirmed: boolean
  refineLoading: boolean
  selectedFilePath: string | null
  executorLabel: string
  intentValidation?:
    | { kind: 'model'; label: string }
    | { kind: 'devOnly' }
    | { kind: 'none' }
  runDecisions: RunDecision[]
  decisionResolvingIds: string[]
  focusedDecisionId: string | null
  restoredPendingDecisionIds: string[]
  showRunApproval: boolean
  planSavingEdits: boolean
  onApproveIntent: (
    answers: Array<{ questionId: string; answer: string; selectedOptionId?: string }>,
  ) => void
  onReviseIntent: () => void
  onConfirmRefinement: (payload: Parameters<
    ReturnType<typeof useWorkbenchStore.getState>['confirmRefinement']
  >[0]) => void
  onReviseRefinement: () => void
  onBuildPlan: () => void
  onRevisePlan: () => void
  onSavePlanEdits: (patch: {
    objective: string
    steps: ImplementationPlan['steps']
    todos: ImplementationPlan['todos']
    rationale: string
  }) => void
  onSubmitPlanClarification: (
    answers: Array<{ questionId: string; answer: string; selectedOptionId?: string }>,
  ) => void
  onFocusRestoredDecision: () => void
  onResolveDecision: (
    decision: RunDecision,
    optionId: string,
    text?: string,
    status?: 'resolved' | 'declined',
  ) => void
  onApproveRun: () => void
  onRejectRun: () => void
}

export function mapNodeConfirmHostVisible(input: {
  pendingRoutingConfirm: unknown
  pendingIntent: { status: string } | null
  pendingRefinement: unknown
  refinementConfirmed: boolean
  pendingPlan: unknown
  planConfirmed: boolean
  runDecisions: ReadonlyArray<{ status: string }>
  verificationCommandApproval: { status: string } | null
}): boolean {
  const showIntent = input.pendingIntent?.status === 'draft'
  const showRefinement = Boolean(
    input.pendingRefinement && !input.pendingIntent && !input.refinementConfirmed,
  )
  const showPlan = Boolean(input.pendingPlan && !input.planConfirmed)
  const showDecisions = input.runDecisions.some(
    (item) => item.status === 'pending' || item.status === 'submitting',
  )
  const showRunApproval = input.verificationCommandApproval?.status === 'approval_required'
  return (
    Boolean(input.pendingRoutingConfirm) ||
    showIntent ||
    showRefinement ||
    showPlan ||
    showDecisions ||
    showRunApproval
  )
}

export function FunctionMapNodeConfirmHostView({
  pendingRoutingConfirm,
  pendingIntent,
  pendingRefinement,
  refinementConfirmed,
  pendingPlan,
  planConfirmed,
  refineLoading,
  selectedFilePath,
  executorLabel,
  intentValidation,
  runDecisions,
  decisionResolvingIds,
  focusedDecisionId,
  restoredPendingDecisionIds,
  showRunApproval,
  planSavingEdits,
  onApproveIntent,
  onReviseIntent,
  onConfirmRefinement,
  onReviseRefinement,
  onBuildPlan,
  onRevisePlan,
  onSavePlanEdits,
  onSubmitPlanClarification,
  onFocusRestoredDecision,
  onResolveDecision,
  onApproveRun,
  onRejectRun,
}: FunctionMapNodeConfirmHostViewProps) {
  const { ts } = useI18n()
  const showIntent = pendingIntent?.status === 'draft'
  const showRefinement = Boolean(pendingRefinement && !pendingIntent && !refinementConfirmed)
  const showPlan = Boolean(pendingPlan && !planConfirmed)
  const showDecisions = runDecisions.some(
    (item) => item.status === 'pending' || item.status === 'submitting',
  )
  const visible =
    pendingRoutingConfirm ||
    showIntent ||
    showRefinement ||
    showPlan ||
    showDecisions ||
    showRunApproval

  if (!visible) return null

  return (
    <div
      className={styles.host}
      data-testid="function-map-node-confirm-host"
      onMouseDown={(event) => event.stopPropagation()}
    >
      {showDecisions ? (
        <PendingRunDecisions
          decisions={runDecisions}
          resolvingIds={decisionResolvingIds}
          focusedDecisionId={focusedDecisionId}
          restoredPendingDecisionIds={restoredPendingDecisionIds}
          onFocusRestored={onFocusRestoredDecision}
          onResolve={onResolveDecision}
        />
      ) : null}
      {showIntent && pendingIntent ? (
        <RequestIntentCard
          intent={pendingIntent}
          busy={refineLoading}
          executorLabel={executorLabel}
          {...(intentValidation ? { validation: intentValidation } : {})}
          onApprove={onApproveIntent}
          onRevise={onReviseIntent}
        />
      ) : null}
      {showRefinement && pendingRefinement ? (
        <PromptRefinementCard
          refinement={pendingRefinement}
          targetFile={selectedFilePath}
          confirmed={refinementConfirmed}
          confirming={refineLoading}
          onConfirm={onConfirmRefinement}
          onRevise={onReviseRefinement}
        />
      ) : null}
      {pendingRoutingConfirm ? <RoutingConfirmCard /> : null}
      {showPlan && pendingPlan ? (
        <PlanReviewCard
          plan={pendingPlan}
          confirmed={planConfirmed}
          submittingClarification={refineLoading}
          onBuild={onBuildPlan}
          onRevise={onRevisePlan}
          savingEdits={planSavingEdits}
          onSaveEdits={onSavePlanEdits}
          onSubmitClarification={onSubmitPlanClarification}
        />
      ) : null}
      {showRunApproval ? (
        <div className={styles.runApproval}>
          <Button variant="primary" size="sm" onClick={onApproveRun}>
            {ts('map.liveGraph.approve')}
          </Button>
          <Button variant="danger" size="sm" onClick={onRejectRun}>
            {ts('map.liveGraph.reject')}
          </Button>
        </div>
      ) : null}
    </div>
  )
}

export default function FunctionMapNodeConfirmHost() {
  const nodeId = useMapNodeComposerStore((s) => s.nodeId)
  const setDraft = useMapNodeComposerStore((s) => s.setDraft)
  const pendingRoutingConfirm = useWorkbenchStore((s) => s.pendingRoutingConfirm)
  const pendingIntent = useWorkbenchStore((s) => s.pendingIntent)
  const pendingRefinement = useWorkbenchStore((s) => s.pendingRefinement)
  const refinementConfirmed = useWorkbenchStore((s) => s.refinementConfirmed)
  const pendingPlan = useWorkbenchStore((s) => s.pendingPlan)
  const planConfirmed = useWorkbenchStore((s) => s.planConfirmed)
  const refineLoading = useWorkbenchStore((s) => s.refineLoading)
  const selectedFilePath = useWorkbenchStore((s) => s.selectedFilePath)
  const settings = useWorkbenchStore((s) => s.settings)
  const executorOptions = useWorkbenchStore((s) => s.executorOptions)
  const runDecisions = useWorkbenchStore((s) => s.runDecisions)
  const decisionResolvingIds = useWorkbenchStore((s) => s.decisionResolvingIds)
  const focusedDecisionId = useWorkbenchStore((s) => s.focusedDecisionId)
  const restoredPendingDecisionIds = useWorkbenchStore((s) => s.restoredPendingDecisionIds)
  const verificationCommandApproval = useWorkbenchStore((s) => s.verificationCommandApproval)
  const approveRequestIntent = useWorkbenchStore((s) => s.approveRequestIntent)
  const reviseRequestIntent = useWorkbenchStore((s) => s.reviseRequestIntent)
  const confirmRefinement = useWorkbenchStore((s) => s.confirmRefinement)
  const reviseRefinement = useWorkbenchStore((s) => s.reviseRefinement)
  const confirmPlanBuild = useWorkbenchStore((s) => s.confirmPlanBuild)
  const revisePlan = useWorkbenchStore((s) => s.revisePlan)
  const savePlanEdits = useWorkbenchStore((s) => s.savePlanEdits)
  const submitPlanClarification = useWorkbenchStore((s) => s.submitPlanClarification)
  const resolveRunDecision = useWorkbenchStore((s) => s.resolveRunDecision)
  const focusRestoredPendingDecision = useWorkbenchStore((s) => s.focusRestoredPendingDecision)
  const approveFromGraph = useWorkbenchStore((s) => s.approveFromGraph)
  const rejectFromGraph = useWorkbenchStore((s) => s.rejectFromGraph)
  const [planSavingEdits, setPlanSavingEdits] = useState(false)

  const pendingIntentRuntimeId =
    pendingIntent?.executorSelection.kind === 'runtime'
      ? pendingIntent.executorSelection.runtimeProfileId
      : null
  const pendingIntentExecutorLabel = (() => {
    if (!pendingIntent) return ''
    const snapshot = pendingIntent.executorSnapshot
    if (snapshot) return snapshot.profile.displayName ?? snapshot.profile.name
    const selection = pendingIntent.executorSelection
    if (selection.kind === 'runtime') {
      return (
        executorOptions.find((option) => option.executorId === selection.runtimeProfileId)?.label ??
        selection.runtimeProfileId
      )
    }
    return (
      settings?.modelProfiles.find((profile) => profile.id === selection.modelProfileId)?.name ??
      selection.modelProfileId
    )
  })()
  const intentValidation =
    pendingIntentRuntimeId !== null
      ? pendingIntent?.validatorSnapshot
        ? {
            kind: 'model' as const,
            label: modelProfileLabel(pendingIntent.validatorSnapshot.profile),
          }
        : executorOptions.find((option) => option.executorId === pendingIntentRuntimeId)?.devOnly
          ? { kind: 'devOnly' as const }
          : { kind: 'none' as const }
      : undefined

  return (
    <FunctionMapNodeConfirmHostView
      pendingRoutingConfirm={Boolean(pendingRoutingConfirm)}
      pendingIntent={pendingIntent}
      pendingRefinement={pendingRefinement}
      refinementConfirmed={refinementConfirmed}
      pendingPlan={pendingPlan}
      planConfirmed={planConfirmed}
      refineLoading={refineLoading}
      selectedFilePath={selectedFilePath}
      executorLabel={pendingIntentExecutorLabel}
      {...(intentValidation ? { intentValidation } : {})}
      runDecisions={runDecisions}
      decisionResolvingIds={decisionResolvingIds}
      focusedDecisionId={focusedDecisionId}
      restoredPendingDecisionIds={restoredPendingDecisionIds}
      showRunApproval={verificationCommandApproval?.status === 'approval_required'}
      planSavingEdits={planSavingEdits}
      onApproveIntent={(answers) => void approveRequestIntent(answers)}
      onReviseIntent={() => {
        if (!pendingIntent) return
        const rawRequest = pendingIntent.rawRequest
        restoreChatDraft(() => reviseRequestIntent())
        if (nodeId) setDraft(nodeId, emptyComposerDraft(rawRequest))
      }}
      onConfirmRefinement={(payload) => void confirmRefinement(payload)}
      onReviseRefinement={() => {
        if (!pendingRefinement) return
        const understood = pendingRefinement.understood
        restoreChatDraft(() => reviseRefinement())
        if (nodeId) setDraft(nodeId, emptyComposerDraft(understood))
      }}
      onBuildPlan={() => void confirmPlanBuild()}
      onRevisePlan={() => {
        if (!pendingPlan) return
        const objective = pendingPlan.objective
        restoreChatDraft(() => revisePlan())
        if (nodeId) setDraft(nodeId, emptyComposerDraft(objective))
      }}
      onSavePlanEdits={(patch) => {
        setPlanSavingEdits(true)
        void savePlanEdits(patch).finally(() => setPlanSavingEdits(false))
      }}
      onSubmitPlanClarification={(answers) => void submitPlanClarification(answers)}
      onFocusRestoredDecision={() => focusRestoredPendingDecision()}
      onResolveDecision={(decision, optionId, text, status) =>
        void resolveRunDecision(decision, optionId, text, status)
      }
      onApproveRun={() => void approveFromGraph()}
      onRejectRun={() => rejectFromGraph()}
    />
  )
}
