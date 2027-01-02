import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterEach, describe, expect, it, vi } from 'vitest'

import type { DiagramArtifact, ProjectOSApi, WireframePack } from '@contracts/index'
import { emptyComposerDraft } from '@contracts/index'
import { createMockSampleWorkspace } from '../../../client/mock-project-os-api-client.js'
import { useDiagramGraphStore } from './diagramGraphStore'
import { useWireframePackStore } from './wireframePackStore'
import { useWorkbenchStore } from './workbenchStore'

const originalGenerate = useDiagramGraphStore.getState().generate
const originalEnsureSkill = useDiagramGraphStore.getState().ensureSkill
const originalLoad = useDiagramGraphStore.getState().loadForWorkspace
const originalStyle = useDiagramGraphStore.getState().ensureUnifiedStyle

afterEach(() => {
  useDiagramGraphStore.setState({
    generate: originalGenerate,
    ensureSkill: originalEnsureSkill,
    loadForWorkspace: originalLoad,
    ensureUnifiedStyle: originalStyle,
    composerDraft: '',
    pendingSummary: null,
    error: null,
  })
  useWireframePackStore.getState().clear()
  useWireframePackStore.setState({ composerDraft: '', lastGenerateResult: null, pendingPackUpdate: null })
  useWorkbenchStore.setState({
    project: null,
    messages: [],
    composerDraft: emptyComposerDraft(),
    refineLoading: false,
    globalAgentActive: false,
    locale: 'en',
  })
})

function readyChat() {
  const workspace = createMockSampleWorkspace()
  useWorkbenchStore.setState({
    client: {} as ProjectOSApi,
    project: workspace.project,
    graph: workspace.graph,
    tree: workspace.semanticTree,
    globalAgentActive: true,
    chatMode: 'ask',
    locale: 'en',
    messages: [],
    composerDraft: emptyComposerDraft(),
    selectedNodeId: null,
    selectedFilePath: null,
    pendingFileOwnerChoice: null,
    fileScopeError: null,
  })
}

function fallbackArtifact(): DiagramArtifact {
  return {
    id: 'diagram_fallback',
    title: 'Sample sequence',
    visualType: 'sequence',
    prompt: 'Draw a sequence diagram of bearer token refresh on 401',
    createdAt: '2026-12-29T00:00:00.000Z',
    htmlRelPath: 'diagrams/diagram_fallback.html',
    html: '<html>sample</html>',
    isFallbackMock: true,
    fallbackReason: 'no_live_model',
  }
}

describe('PSC-C Chat Diagram / Wireframe routing', () => {
  it('does not write Chat text into Diagram or Wireframe composer drafts', () => {
    const source = readFileSync(
      join(dirname(fileURLToPath(import.meta.url)), 'workbenchStore.ts'),
      'utf8',
    )
    expect(source).not.toContain('setComposerDraft(visiblePrompt)')
    expect(source).toContain("preserveComposerDraft: true")
  })

  it('keeps the Diagram composer draft and declares a sample diagram', async () => {
    readyChat()
    useDiagramGraphStore.setState({
      composerDraft: 'keep diagram draft',
      styleChosen: true,
      ensureSkill: vi.fn(async () => undefined),
      loadForWorkspace: vi.fn(async () => undefined),
      ensureUnifiedStyle: vi.fn(async () => undefined),
      generate: vi.fn(async () => fallbackArtifact()),
    })

    await useWorkbenchStore
      .getState()
      .sendPrompt('Draw a sequence diagram of bearer token refresh on 401')

    expect(useDiagramGraphStore.getState().generate).toHaveBeenCalledWith('chat', {
      prompt: 'Draw a sequence diagram of bearer token refresh on 401',
      preserveComposerDraft: true,
    })
    expect(useDiagramGraphStore.getState().composerDraft).toBe('keep diagram draft')
    expect(useWorkbenchStore.getState().messages.at(-1)?.content).toMatch(/sample diagram/i)
    expect(useWorkbenchStore.getState().messages.at(-1)?.content).toMatch(/not live model output/i)
  })

  it('keeps the Wireframe composer draft and asks Chat to clarify instead of claiming success', async () => {
    readyChat()
    const pack = {
      id: 'wfp_keep',
      title: 'Team board',
    } as WireframePack
    useWireframePackStore.setState({
      composerDraft: 'keep wireframe draft',
      currentPack: pack,
    })
    useDiagramGraphStore.setState({
      composerDraft: 'keep diagram draft',
      generate: vi.fn(async () => {
        useWireframePackStore.setState({
          lastGenerateResult: {
            kind: 'clarify',
            packId: pack.id,
            clarifyQuestion: 'Which screens should this pack include?',
          },
          error: 'Which screens should this pack include?',
        })
        return null
      }),
    })

    await useWorkbenchStore
      .getState()
      .sendPrompt('Build a wireframe screen pack for a team board')

    expect(useDiagramGraphStore.getState().generate).toHaveBeenCalledWith('chat', {
      prompt: 'Build a wireframe screen pack for a team board',
      preserveComposerDraft: true,
    })
    expect(useWireframePackStore.getState().composerDraft).toBe('keep wireframe draft')
    expect(useDiagramGraphStore.getState().composerDraft).toBe('keep diagram draft')
    expect(useWorkbenchStore.getState().messages.at(-1)?.content).toMatch(/was not changed/i)
    expect(useWorkbenchStore.getState().messages.at(-1)?.content).toMatch(/Which screens/)
  })
})
