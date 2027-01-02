import { afterEach, describe, expect, it, vi } from 'vitest'

import type { ProjectOSApi } from '@contracts/index'
import { emptyComposerDraft } from '@contracts/index'
import { createMockSampleWorkspace } from '../../../client/mock-project-os-api-client.js'
import { useWorkbenchStore } from './workbenchStore'

afterEach(() => {
  useWorkbenchStore.setState({
    project: null,
    refineLoading: false,
    flowStatus: 'idle',
    queuedPrompts: [],
    composerDraft: emptyComposerDraft(),
    messages: [],
    chatMode: 'ask',
  })
})

describe('sendPrompt mid-run queue', () => {
  it('queues Enter while a turn is active and flushes when idle', async () => {
    const workspace = createMockSampleWorkspace()
    const askAgent = vi.fn(async () => ({
      id: 'ans_1',
      answer: 'done',
      createdAt: '2026-12-30T00:00:00.000Z',
      scope: { kind: 'global' as const },
      responseLanguage: { validation: 'ok' as const },
    }))
    useWorkbenchStore.setState({
      client: { askAgent } as unknown as ProjectOSApi,
      project: workspace.project,
      graph: workspace.graph,
      tree: workspace.semanticTree,
      selectedNodeId: null,
      selectedFilePath: null,
      globalAgentActive: true,
      chatMode: 'ask',
      composerPin: 'auto',
      locale: 'en',
      messages: [],
      refineLoading: true,
      flowStatus: 'idle',
      queuedPrompts: [],
      composerDraft: emptyComposerDraft('follow up while busy'),
    })

    await useWorkbenchStore.getState().sendPrompt('follow up while busy')

    expect(askAgent).not.toHaveBeenCalled()
    expect(useWorkbenchStore.getState().queuedPrompts).toHaveLength(1)
    expect(useWorkbenchStore.getState().queuedPrompts[0]?.draft.text).toBe(
      'follow up while busy',
    )
    expect(useWorkbenchStore.getState().composerDraft.text).toBe('')

    useWorkbenchStore.setState({ refineLoading: false, flowStatus: 'idle' })
    useWorkbenchStore.getState().flushQueuedPromptIfIdle()
    await vi.waitFor(() => expect(askAgent).toHaveBeenCalledTimes(1))
    expect(useWorkbenchStore.getState().queuedPrompts).toHaveLength(0)
  })

  it('removes a queued item before flush', async () => {
    useWorkbenchStore.setState({
      project: createMockSampleWorkspace().project,
      refineLoading: true,
      flowStatus: 'running',
      queuedPrompts: [],
      chatMode: 'ask',
      composerPin: 'auto',
      globalAgentActive: true,
      selectedNodeId: null,
      selectedFilePath: null,
      locale: 'en',
      messages: [],
      composerDraft: emptyComposerDraft(),
    })
    await useWorkbenchStore.getState().sendPrompt('one')
    await useWorkbenchStore.getState().sendPrompt('two')
    const ids = useWorkbenchStore.getState().queuedPrompts.map((item) => item.id)
    expect(ids).toHaveLength(2)
    useWorkbenchStore.getState().removeQueuedPrompt(ids[0]!)
    expect(useWorkbenchStore.getState().queuedPrompts.map((item) => item.draft.text)).toEqual([
      'two',
    ])
    useWorkbenchStore.getState().clearQueuedPrompts()
    expect(useWorkbenchStore.getState().queuedPrompts).toEqual([])
  })
})
