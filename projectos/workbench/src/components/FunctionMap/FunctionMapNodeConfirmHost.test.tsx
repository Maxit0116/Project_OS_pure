import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import type { RequestIntent } from '@contracts/index'
import { useWorkbenchStore } from '../../state/workbenchStore'
import {
  FunctionMapNodeConfirmHostView,
  mapNodeConfirmHostVisible,
} from './FunctionMapNodeConfirmHost'

const intent: RequestIntent = {
  version: '0.1.0',
  id: 'intent_login',
  projectId: 'project',
  rawRequest: '给登录加上失败提示',
  goal: 'Show a login failure hint.',
  kind: 'change',
  entryNodeId: 'feat_login',
  touches: [{ nodeId: 'feat_login', reason: 'Adds an error hint', allow: { editExisting: true, addParts: false, deletePartIds: [] } }],
  structuralEffects: [],
  assumptions: [],
  outOfScope: [],
  acceptance: ['A failed login shows a hint.'],
  questions: [{ id: 'copy', text: 'Which error copy should appear?' }],
  executorSelection: { kind: 'model', modelProfileId: 'model_1' },
  baseGraphHash: 'sha256:graph',
  revision: 1,
  status: 'draft',
}

const noop = () => undefined

function renderHost(
  patch: Partial<Parameters<typeof FunctionMapNodeConfirmHostView>[0]> = {},
) {
  useWorkbenchStore.setState({ locale: 'en' })
  return renderToStaticMarkup(
    <FunctionMapNodeConfirmHostView
      pendingRoutingConfirm={false}
      pendingIntent={null}
      pendingRefinement={null}
      refinementConfirmed={false}
      pendingPlan={null}
      planConfirmed={false}
      refineLoading={false}
      selectedFilePath={null}
      executorLabel="Reasoning model"
      runDecisions={[]}
      decisionResolvingIds={[]}
      focusedDecisionId={null}
      restoredPendingDecisionIds={[]}
      showRunApproval={false}
      planSavingEdits={false}
      onApproveIntent={noop}
      onReviseIntent={noop}
      onConfirmRefinement={noop}
      onReviseRefinement={noop}
      onBuildPlan={noop}
      onRevisePlan={noop}
      onSavePlanEdits={noop}
      onSubmitPlanClarification={noop}
      onFocusRestoredDecision={noop}
      onResolveDecision={noop}
      onApproveRun={noop}
      onRejectRun={noop}
      {...patch}
    />,
  )
}

describe('FunctionMapNodeConfirmHost', () => {
  it('stays hidden when the map turn has no confirmation gate', () => {
    expect(
      mapNodeConfirmHostVisible({
        pendingRoutingConfirm: null,
        pendingIntent: null,
        pendingRefinement: null,
        refinementConfirmed: false,
        pendingPlan: null,
        planConfirmed: false,
        runDecisions: [],
        verificationCommandApproval: null,
      }),
    ).toBe(false)
    expect(renderHost()).toBe('')
  })

  it('renders an intent with questions so the user can finish confirmation on the map', () => {
    const html = renderHost({ pendingIntent: intent })
    expect(html).toContain('data-testid="function-map-node-confirm-host"')
    expect(html).toContain('data-pending-confirm="intent:intent_login"')
    expect(html).toContain('Which error copy should appear?')
    expect(html).toContain('Show a login failure hint.')
  })
})
