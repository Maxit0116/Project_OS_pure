import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import type {
  DebugSession,
  DiagramArtifact,
  DiagramProposal,
  DiagramRef,
  ImplementationPlan,
  ProjectOSApi,
} from '@contracts/index'
import { createMockSampleWorkspace } from '../../../client/mock-project-os-api-client.js'
import {
  DIAGRAM_JOB_INTERRUPTED,
  reconcileDiagramRefs,
  resetAgentDiagramJobsForTests,
} from './agentDiagramJobs'
import {
  dispatchAgentDiagramProposals,
  dispatchDiagramProposals,
  generateDiagramForRef,
} from './agentDiagramRunner'
import { useDiagramAutonomyStore } from './diagramAutonomyStore'
import { useDiagramGraphStore } from './diagramGraphStore'
import { openDiagramFromRef } from './diagramNavigation'
import { useWorkbenchStore } from './workbenchStore'

const proposal: DiagramProposal = {
  title: 'Login flow',
  prompt: 'Draw the login flow',
  visualType: 'flowchart',
  kind: 'explain',
  reason: 'Shows how sign-in works',
}

const artifact = { id: 'diagram_1', visualType: 'flowchart' } as unknown as DiagramArtifact

function refsOf(messageId: string): DiagramRef[] {
  return useWorkbenchStore.getState().messages.find((m) => m.id === messageId)?.diagramRefs ?? []
}

function setup(generateDiagram: ReturnType<typeof vi.fn>) {
  const workspace = createMockSampleWorkspace()
  useWorkbenchStore.setState({
    client: { generateDiagram } as unknown as ProjectOSApi,
    project: workspace.project,
    messages: [{
      id: 'a1',
      role: 'assistant',
      content: 'The login flow validates the token first.',
      timestamp: '2026-10-19T00:00:00.000Z',
    }],
    toasts: [],
  })
}

const registerArtifact = vi.fn()

beforeEach(() => {
  resetAgentDiagramJobsForTests()
  registerArtifact.mockReset()
  useDiagramGraphStore.setState({ registerArtifact })
  useDiagramAutonomyStore.setState({ mode: 'auto' })
})

afterEach(() => {
  useWorkbenchStore.setState({ messages: [], toasts: [], project: null })
})

describe('agent diagram runner', () => {
  it('auto mode generates in the background and marks the ref ready', async () => {
    const generateDiagram = vi.fn().mockResolvedValue(artifact)
    setup(generateDiagram)

    const refs = dispatchAgentDiagramProposals({ messageId: 'a1', proposals: [proposal] })
    expect(refs).toHaveLength(1)
    expect(refsOf('a1')[0]?.status).toBe('generating')

    await vi.waitFor(() => expect(refsOf('a1')[0]?.status).toBe('ready'))
    expect(refsOf('a1')[0]).toMatchObject({ diagramId: 'diagram_1', title: 'Login flow' })
    expect(registerArtifact).toHaveBeenCalledWith(artifact)
    const input = generateDiagram.mock.calls[0]?.[1]
    expect(input.origin).toMatchObject({ trigger: 'agent', messageId: 'a1', refId: refs[0]!.refId })
    expect(input.contextNotes).toContain('validates the token first')
    expect(useWorkbenchStore.getState().toasts.length).toBe(1)
  })

  it('records the failure on the ref instead of inventing a diagram', async () => {
    const generateDiagram = vi.fn().mockRejectedValue(new Error('quality checks failed'))
    setup(generateDiagram)

    dispatchAgentDiagramProposals({ messageId: 'a1', proposals: [proposal] })
    await vi.waitFor(() => expect(refsOf('a1')[0]?.status).toBe('failed'))
    expect(refsOf('a1')[0]?.error).toBe('quality checks failed')
    expect(refsOf('a1')[0]?.diagramId).toBeUndefined()
    expect(registerArtifact).not.toHaveBeenCalled()
  })

  it('suggest mode waits for the person, off mode does nothing', async () => {
    const generateDiagram = vi.fn().mockResolvedValue(artifact)
    setup(generateDiagram)

    useDiagramAutonomyStore.setState({ mode: 'off' })
    expect(dispatchAgentDiagramProposals({ messageId: 'a1', proposals: [proposal] })).toEqual([])
    expect(refsOf('a1')).toEqual([])

    useDiagramAutonomyStore.setState({ mode: 'suggest' })
    const [ref] = dispatchAgentDiagramProposals({ messageId: 'a1', proposals: [proposal] })
    expect(refsOf('a1')[0]?.status).toBe('suggested')
    expect(generateDiagram).not.toHaveBeenCalled()

    await generateDiagramForRef(ref!.refId)
    expect(refsOf('a1')[0]?.status).toBe('ready')
    expect(generateDiagram).toHaveBeenCalledTimes(1)
  })
})

describe('plan and debug hosts', () => {
  const plan = {
    version: '0.1.0',
    id: 'plan_1',
    projectId: 'p',
    scope: { kind: 'global' },
    objective: 'Add dedupe',
    steps: [{ id: 's1', description: 'Add a key', affectedFiles: [], acceptanceCriteria: [] }],
    todos: [],
    ambiguities: [],
    rationale: 'Because',
    status: 'ready',
    createdAt: '2026-10-19T00:00:00.000Z',
    updatedAt: '2026-10-19T00:00:00.000Z',
  } as unknown as ImplementationPlan

  const debugSession = {
    version: '0.1.0',
    sessionId: 'dbg_1',
    projectId: 'p',
    scope: { kind: 'global' },
    bugDescription: 'boom',
    reproSteps: [],
    hypotheses: [{ id: 'hyp_a', summary: 'Null owner', confidence: 0.7, evidence: [] }],
    chosenRootCauseId: 'hyp_a',
    instrumentation: [],
    logEntries: [],
    phase: 'fix',
    verification: { status: 'not_run' },
    createdAt: '2026-10-19T00:00:00.000Z',
    updatedAt: '2026-10-19T00:00:00.000Z',
  } as unknown as DebugSession

  it('generates a plan diagram and keeps it on the plan, grounded in the plan text', async () => {
    const generateDiagram = vi.fn().mockResolvedValue(artifact)
    setup(generateDiagram)
    useWorkbenchStore.setState({ pendingPlan: plan })

    dispatchDiagramProposals({ host: { kind: 'plan', planId: 'plan_1' }, proposals: [proposal] })
    expect(useWorkbenchStore.getState().pendingPlan?.diagramRefs?.[0]?.status).toBe('generating')

    await vi.waitFor(() =>
      expect(useWorkbenchStore.getState().pendingPlan?.diagramRefs?.[0]?.status).toBe('ready'),
    )
    const input = generateDiagram.mock.calls[0]?.[1]
    expect(input.contextNotes).toContain('Implementation plan')
    expect(input.contextNotes).toContain('Add a key')
    expect(input.origin.messageId).toBeUndefined()
    useWorkbenchStore.setState({ pendingPlan: null })
  })

  it('generates a debug diagram and keeps it on the session', async () => {
    const generateDiagram = vi.fn().mockRejectedValue(new Error('no model'))
    setup(generateDiagram)
    useWorkbenchStore.setState({ debugSession })

    dispatchDiagramProposals({ host: { kind: 'debug', sessionId: 'dbg_1' }, proposals: [proposal] })
    await vi.waitFor(() =>
      expect(useWorkbenchStore.getState().debugSession?.diagramRefs?.[0]?.status).toBe('failed'),
    )
    expect(generateDiagram.mock.calls[0]?.[1].contextNotes).toContain('Root cause: Null owner')
    useWorkbenchStore.setState({ debugSession: null })
  })
})

describe('reconcileDiagramRefs', () => {
  it('turns a generating ref with no live job into a retryable failure', () => {
    const ref: DiagramRef = {
      refId: 'dref_x',
      status: 'generating',
      kind: 'explain',
      title: 'T',
      visualType: 'auto',
      reason: '',
      prompt: 'p',
      createdAt: '2026-10-19T00:00:00.000Z',
    }
    expect(reconcileDiagramRefs([ref])[0]).toMatchObject({
      status: 'failed',
      error: DIAGRAM_JOB_INTERRUPTED,
    })
  })
})

describe('openDiagramFromRef', () => {
  it('marks the ref as removed when the diagram no longer exists', async () => {
    const generateDiagram = vi.fn()
    setup(generateDiagram)
    useDiagramGraphStore.setState({ currentArtifactId: null })
    useWorkbenchStore.setState((state) => ({
      client: {
        ...(state.client as object),
        getDiagram: vi.fn().mockResolvedValue(null),
      } as unknown as ProjectOSApi,
      messages: state.messages.map((message) => ({
        ...message,
        diagramRefs: [{
          refId: 'dref_gone',
          status: 'ready' as const,
          kind: 'explain' as const,
          title: 'Gone',
          visualType: 'flowchart',
          reason: '',
          prompt: 'p',
          diagramId: 'diagram_gone',
          createdAt: '2026-10-19T00:00:00.000Z',
        }],
      })),
    }))

    const ref = refsOf('a1')[0]!
    expect(await openDiagramFromRef(ref, { from: 'chat' })).toBe(false)
    expect(refsOf('a1')[0]).toMatchObject({ status: 'failed', error: 'removed' })
    expect(refsOf('a1')[0]?.diagramId).toBeUndefined()
  })
})
