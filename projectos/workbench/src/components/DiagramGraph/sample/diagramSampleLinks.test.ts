import { afterEach, describe, expect, it, vi } from 'vitest'
import type { DiagramRef } from '@contracts/index'
import { useChatSessionStore } from '../../../state/chatSessionStore'
import { useDiagramGraphStore } from '../../../state/diagramGraphStore'
import { openDiagramById } from '../../../state/diagramNavigation'
import { getSampleSession, hasSampleSessions } from '../../../state/sampleSessionRegistry'
import { useWorkbenchStore } from '../../../state/workbenchStore'
import { buildDiagramSampleArtifacts } from './diagramGraphSampleData'
import { useDiagramGraphSampleStore } from './diagramGraphSampleStore'
import {
  DIAGRAM_SAMPLE_SESSION_KINDS,
  buildDiagramSampleSessions,
  diagramSampleSessionId,
  isDiagramSampleArtifactId,
} from './diagramSampleLinks'

const sampleWorkspace = vi.hoisted(() => ({ active: false }))
vi.mock('../../../sampleWorkspace/sampleWorkspaceActive', () => ({
  isSampleWorkspaceHydrationActive: () => sampleWorkspace.active,
  setSampleWorkspaceHydrationActive: (active: boolean) => {
    sampleWorkspace.active = active
  },
}))

function refsOf(record: ReturnType<typeof buildDiagramSampleSessions>[number]): DiagramRef[] {
  return [
    ...record.messages.flatMap((message) => message.diagramRefs ?? []),
    ...(record.snapshot?.pendingPlan?.diagramRefs ?? []),
    ...(record.snapshot?.debugSession?.diagramRefs ?? []),
  ]
}

afterEach(async () => {
  useDiagramGraphSampleStore.getState().disable()
  await vi.waitFor(() => expect(hasSampleSessions()).toBe(false))
})

describe.each(['en', 'zh'] as const)('diagram sample ↔ chat links (%s)', (locale) => {
  const artifacts = buildDiagramSampleArtifacts(locale)
  const sessions = buildDiagramSampleSessions(locale)

  it('every card in the sample sessions opens a sample diagram that exists', () => {
    const ids = new Set(artifacts.map((artifact) => artifact.id))
    const refs = sessions.flatMap(refsOf)
    expect(refs.length).toBeGreaterThanOrEqual(5)
    for (const ref of refs) {
      expect(ref.status).toBe('ready')
      expect(isDiagramSampleArtifactId(ref.diagramId)).toBe(true)
      expect(ids.has(ref.diagramId!)).toBe(true)
    }
    expect(new Set(refs.map((ref) => ref.refId)).size).toBe(refs.length)
  })

  it('covers Ask, Plan and Debug hosts', () => {
    expect(sessions.map((record) => record.head.id)).toEqual(
      DIAGRAM_SAMPLE_SESSION_KINDS.map(diagramSampleSessionId),
    )
    expect(refsOf(sessions[0]!).length).toBeGreaterThanOrEqual(3)
    expect(sessions[1]!.snapshot?.pendingPlan?.diagramRefs?.length).toBe(1)
    expect(sessions[2]!.snapshot?.debugSession?.diagramRefs?.length).toBe(1)
  })

  it('every agent-drawn diagram points back at the session, message and card that attached it', () => {
    const byId = new Map(sessions.map((record) => [record.head.id, record]))
    const agentDrawn = artifacts.filter((artifact) => artifact.origin?.trigger === 'agent')
    expect(agentDrawn.length).toBeGreaterThanOrEqual(3)
    for (const artifact of agentDrawn) {
      const session = byId.get(artifact.sourceSessionId ?? '')
      expect(session, artifact.id).toBeTruthy()
      expect(session!.messages.some((message) => message.id === artifact.origin?.messageId)).toBe(true)
      expect(refsOf(session!).some((ref) => ref.refId === artifact.origin?.refId && ref.diagramId === artifact.id)).toBe(true)
    }
  })

  it('keeps one diagram hand-drawn, with no source conversation', () => {
    const standalone = artifacts.filter((artifact) => artifact.origin?.trigger === 'user')
    expect(standalone.map((artifact) => artifact.id)).toEqual(['diag_sample_state'])
    expect(standalone[0]!.sourceSessionId).toBeNull()
  })
})

describe('sample sessions stay in memory', () => {
  it('lists the sessions while the sample is on and removes them when it is off', async () => {
    useDiagramGraphSampleStore.getState().enable('gallery')
    expect(useDiagramGraphSampleStore.getState().sessionsLinked).toBe(true)
    expect(getSampleSession(diagramSampleSessionId('ask'))).not.toBeNull()
    for (const kind of DIAGRAM_SAMPLE_SESSION_KINDS) {
      expect(useChatSessionStore.getState().heads.some((head) => head.id === diagramSampleSessionId(kind))).toBe(true)
    }
    // The singleton summary card would show the focused diagram a second time.
    expect(useDiagramGraphStore.getState().pendingSummary).toBeNull()

    useDiagramGraphSampleStore.getState().disable()
    await vi.waitFor(() => expect(hasSampleSessions()).toBe(false))
    expect(useChatSessionStore.getState().heads.some((head) => head.id.startsWith('sample_diagram_chat_'))).toBe(false)
  })

  it('never writes a sample session to the project, and opens it from memory', async () => {
    const upsertChatSession = vi.fn(async () => {})
    const getChatSession = vi.fn(async () => null)
    const client = {
      upsertChatSession,
      getChatSession,
      setLastActiveChatSession: vi.fn(async () => {}),
      getChatSessionIndex: vi.fn(async () => ({ version: '0.2.0', pinnedIds: [], heads: [] })),
      deleteChatSession: vi.fn(async () => false),
    }
    useWorkbenchStore.setState({
      client: client as never,
      project: { projectId: 'sample_project' } as never,
      locale: 'en',
    })
    useChatSessionStore.setState({ activeSessionId: 'real_session', heads: [] })

    useDiagramGraphSampleStore.getState().enable('gallery')
    await vi.waitFor(() =>
      expect(useChatSessionStore.getState().activeSessionId).toBe(diagramSampleSessionId('ask')),
    )
    const messages = useWorkbenchStore.getState().messages
    expect(messages.some((message) => (message.diagramRefs?.length ?? 0) > 0)).toBe(true)

    await useChatSessionStore.getState().persistActiveSession()
    expect(upsertChatSession.mock.calls.map(([, record]) => (record as { head: { id: string } }).head.id)).not.toContain(
      diagramSampleSessionId('ask'),
    )
    expect(getChatSession).not.toHaveBeenCalledWith('sample_project', diagramSampleSessionId('ask'))

    await useDiagramGraphSampleStore.getState().activateSession('plan')
    expect(useWorkbenchStore.getState().pendingPlan?.diagramRefs?.[0]?.diagramId).toBe('diag_sample_flowchart')
    await useDiagramGraphSampleStore.getState().activateSession('debug')
    expect(useWorkbenchStore.getState().debugSession?.diagramRefs?.[0]?.diagramId).toBe('diag_sample_sequence')

    useWorkbenchStore.setState({ client: null as never, project: null })
  })
})

describe('jumping to a sample diagram', () => {
  afterEach(() => {
    sampleWorkspace.active = false
  })

  it('does not auto-enable sample mode outside sample-ui-workbench hydration', async () => {
    sampleWorkspace.active = false
    expect(useDiagramGraphSampleStore.getState().enabled).toBe(false)
    const opened = await openDiagramById('diag_sample_sequence', { from: 'agent-flow' })
    expect(opened).toBe(false)
    expect(useDiagramGraphSampleStore.getState().enabled).toBe(false)
  })

  it('loads the sample diagrams on demand while sample-ui-workbench is hydrated', async () => {
    sampleWorkspace.active = true
    expect(useDiagramGraphSampleStore.getState().enabled).toBe(false)
    const opened = await openDiagramById('diag_sample_sequence', { from: 'agent-flow' })
    expect(opened).toBe(true)
    expect(useDiagramGraphStore.getState().currentArtifactId).toBe('diag_sample_sequence')
    expect(useDiagramGraphStore.getState().returnTo).toBe('agent-flow')
    expect(useChatSessionStore.getState().diagramGraphOpen).toBe(true)
    // Loaded for the jump only — no chat sessions were swapped in.
    expect(useDiagramGraphSampleStore.getState().sessionsLinked).toBe(false)
  })

  it('keeps the jump target when the overlay re-applies the sample on open', async () => {
    useDiagramGraphSampleStore.getState().enable('gallery')
    await openDiagramById('diag_sample_data_flow', { from: 'chat' })
    useDiagramGraphSampleStore.getState().applyToWorkbench()
    expect(useDiagramGraphStore.getState().currentArtifactId).toBe('diag_sample_data_flow')
  })
})
