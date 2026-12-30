import { afterEach, describe, expect, it, vi } from 'vitest'

import type { AgentFlowStep, ProjectOSApi } from '@contracts/index'
import { useAgentFlowSampleStore } from '../components/AgentFlow/sample/agentFlowSampleStore'
import { useWorkbenchStore } from './workbenchStore'

const STEP: AgentFlowStep = {
  id: 'step_generate',
  label: 'Generate proposal',
  kind: 'generate_proposal',
  status: 'running',
  relatedNodeIds: [],
  relatedFiles: [],
}

const originalClient = useWorkbenchStore.getState().client

afterEach(() => {
  useAgentFlowSampleStore.getState().disable()
  useWorkbenchStore.setState({
    client: originalClient,
    flowSteps: [],
    flowCorrections: [],
    selectedFlowStepId: null,
    selectedActivityId: null,
    toasts: [],
    locale: 'en',
    activeRunId: null,
  })
})

describe('workbenchStore.injectFlowCorrection', () => {
  it('records a local note and does not call a run continue/correct API', async () => {
    const continueAgentRun = vi.fn()
    const pauseAgentRun = vi.fn()
    const cancelAgentRun = vi.fn()
    const confirmExecution = vi.fn()

    useWorkbenchStore.setState({
      client: {
        continueAgentRun,
        pauseAgentRun,
        cancelAgentRun,
        confirmExecution,
      } as unknown as ProjectOSApi,
      locale: 'en',
      activeRunId: 'run_live',
      flowSteps: [STEP],
      flowCorrections: [],
      selectedFlowStepId: STEP.id,
      selectedActivityId: 'activity_1',
      flowInspectorFollowLive: false,
      toasts: [],
    })

    await useWorkbenchStore.getState().injectFlowCorrection(STEP.id, '  Keep the public API.  ')

    const state = useWorkbenchStore.getState()
    expect(state.flowCorrections).toHaveLength(1)
    expect(state.flowCorrections[0]).toMatchObject({
      stepId: STEP.id,
      message: 'Keep the public API.',
    })
    expect(state.flowSteps[0]?.status).toBe('warning')
    expect(state.selectedFlowStepId).toBeNull()
    expect(state.toasts.at(-1)?.message).toBe(
      'Note saved on this step. The run was not changed.',
    )
    expect(continueAgentRun).not.toHaveBeenCalled()
    expect(pauseAgentRun).not.toHaveBeenCalled()
    expect(cancelAgentRun).not.toHaveBeenCalled()
    expect(confirmExecution).not.toHaveBeenCalled()
  })

  it('ignores an unknown step and a blank note', async () => {
    useWorkbenchStore.setState({
      flowSteps: [STEP],
      flowCorrections: [],
      toasts: [],
    })

    await useWorkbenchStore.getState().injectFlowCorrection('missing_step', 'note')
    await useWorkbenchStore.getState().injectFlowCorrection(STEP.id, '   ')

    expect(useWorkbenchStore.getState().flowCorrections).toEqual([])
    expect(useWorkbenchStore.getState().flowSteps[0]?.status).toBe('running')
    expect(useWorkbenchStore.getState().toasts).toEqual([])
  })

  it('records sample notes locally and leaves the live run untouched', async () => {
    const continueAgentRun = vi.fn()
    useAgentFlowSampleStore.getState().enable('agent')
    const sampleStepId = useAgentFlowSampleStore.getState().snapshot.steps[0]!.id
    const sampleNotesBefore = useAgentFlowSampleStore.getState().localCorrections.length

    useWorkbenchStore.setState({
      client: { continueAgentRun } as unknown as ProjectOSApi,
      locale: 'en',
      activeRunId: 'run_live',
      flowSteps: [STEP],
      flowCorrections: [],
      toasts: [],
    })

    await useWorkbenchStore.getState().injectFlowCorrection(sampleStepId, 'Sample-only note')

    expect(useWorkbenchStore.getState().flowCorrections).toEqual([])
    expect(useAgentFlowSampleStore.getState().localCorrections).toHaveLength(sampleNotesBefore + 1)
    expect(useWorkbenchStore.getState().flowSteps[0]?.status).toBe('running')
    expect(useWorkbenchStore.getState().activeRunId).toBe('run_live')
    expect(useAgentFlowSampleStore.getState().localCorrections.at(-1)?.message).toBe(
      'Sample-only note',
    )
    expect(useWorkbenchStore.getState().toasts.at(-1)?.message).toBe(
      'Sample note saved. Sample mode does not change a live run.',
    )
    expect(continueAgentRun).not.toHaveBeenCalled()
  })
})
