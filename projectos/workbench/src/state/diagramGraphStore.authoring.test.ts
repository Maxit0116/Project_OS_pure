import { afterEach, describe, expect, it, vi } from 'vitest'

import type { DiagramArtifact, ProjectOSApi } from '@contracts/index'
import { DIAGRAM_DESIGN_SKILL_ID } from '@contracts/index'
import { createMockSampleWorkspace } from '../../../client/mock-project-os-api-client.js'
import { useChatSessionStore } from './chatSessionStore'
import { useDiagramGraphStore } from './diagramGraphStore'
import { useWorkbenchStore } from './workbenchStore'

function artifactFixture(overrides?: Partial<DiagramArtifact>): DiagramArtifact {
  return {
    id: 'diag_next',
    title: 'Auth sequence · refined',
    visualType: 'sequence',
    prompt: 'Change the failure branch',
    createdAt: '2026-12-29T00:00:00.000Z',
    htmlRelPath: '.projectos/diagrams/diag_next.html',
    html: '<html><svg></svg></html>',
    ...overrides,
  }
}

function generateInput(
  generateDiagram: ReturnType<typeof vi.fn>,
  callIndex = 0,
): { baseDiagramId?: string } {
  return (generateDiagram.mock.calls[callIndex]?.[1] ?? {}) as { baseDiagramId?: string }
}

function setupClient(generateDiagram: ReturnType<typeof vi.fn>) {
  const workspace = createMockSampleWorkspace()
  useWorkbenchStore.setState({
    client: {
      generateDiagram,
      ensureDiagramDesignSkill: vi.fn(async () => ({
        status: {
          installed: true,
          skillId: DIAGRAM_DESIGN_SKILL_ID,
          hasReferences: true,
        },
        installedNow: false,
      })),
      chooseDiagramStyle: vi.fn(async () => ({
        version: 1 as const,
        styleProfileChosen: true,
        artifacts: [],
      })),
    } as unknown as ProjectOSApi,
    project: workspace.project,
    messages: [],
  })
}

afterEach(() => {
  useDiagramGraphStore.getState().clear()
  useChatSessionStore.setState({ diagramGraphOpen: false })
  useWorkbenchStore.setState({
    project: null,
    messages: [],
  })
})

describe('PSC-D diagram generate default refine', () => {
  it('passes baseDiagramId by default when a current diagram exists', async () => {
    const generateDiagram = vi.fn(async () => artifactFixture())
    setupClient(generateDiagram)
    useDiagramGraphStore.setState({
      currentArtifactId: 'diag_current',
      currentHtml: '<html>current</html>',
      refineMode: false,
      artifacts: [
        {
          id: 'diag_current',
          title: 'Auth sequence',
          visualType: 'sequence',
          prompt: 'Draw auth',
          createdAt: '2026-12-29T00:00:00.000Z',
          htmlRelPath: '.projectos/diagrams/diag_current.html',
        },
      ],
    })

    const artifact = await useDiagramGraphStore.getState().generate('overlay', {
      prompt: 'Change the failure branch to refresh the token first',
    })

    expect(generateDiagram).toHaveBeenCalledWith(
      expect.any(String),
      expect.objectContaining({
        prompt: 'Change the failure branch to refresh the token first',
        baseDiagramId: 'diag_current',
      }),
    )
    expect(artifact?.id).toBe('diag_next')
    expect(useDiagramGraphStore.getState().currentArtifactId).toBe('diag_next')
    expect(useDiagramGraphStore.getState().refineLineage.diag_next).toEqual({
      previousId: 'diag_current',
      previousTitle: 'Auth sequence',
    })
    expect(useDiagramGraphStore.getState().createAsNew).toBe(false)
  })

  it('skips baseDiagramId when the overlay New diagram action is selected', async () => {
    const generateDiagram = vi.fn(async () =>
      artifactFixture({ id: 'diag_brand_new', title: 'Login flowchart' }),
    )
    setupClient(generateDiagram)
    useDiagramGraphStore.setState({
      currentArtifactId: 'diag_current',
      createAsNew: true,
      artifacts: [
        {
          id: 'diag_current',
          title: 'Auth sequence',
          visualType: 'sequence',
          prompt: 'Draw auth',
          createdAt: '2026-12-29T00:00:00.000Z',
          htmlRelPath: '.projectos/diagrams/diag_current.html',
        },
      ],
    })

    await useDiagramGraphStore.getState().generate('overlay', {
      prompt: 'Login flowchart',
    })

    expect(generateInput(generateDiagram).baseDiagramId).toBeUndefined()
  })

  it('still refines from Chat even if the overlay New diagram chip is on', async () => {
    const generateDiagram = vi.fn(async () => artifactFixture())
    setupClient(generateDiagram)
    useChatSessionStore.setState({ diagramGraphOpen: true })
    useDiagramGraphStore.setState({
      currentArtifactId: 'diag_current',
      createAsNew: true,
      composerDraft: 'keep overlay draft',
      artifacts: [
        {
          id: 'diag_current',
          title: 'Auth sequence',
          visualType: 'sequence',
          prompt: 'Draw auth',
          createdAt: '2026-12-29T00:00:00.000Z',
          htmlRelPath: '.projectos/diagrams/diag_current.html',
        },
      ],
    })

    await useDiagramGraphStore.getState().generate('chat', {
      prompt: 'Change the failure branch',
      preserveComposerDraft: true,
    })

    expect(generateInput(generateDiagram)).toEqual(
      expect.objectContaining({ baseDiagramId: 'diag_current' }),
    )
  })

  it('does not refine from Chat when the Diagram overlay is closed', async () => {
    const generateDiagram = vi.fn(async () =>
      artifactFixture({ id: 'diag_brand_new', title: 'Login flowchart' }),
    )
    setupClient(generateDiagram)
    useChatSessionStore.setState({ diagramGraphOpen: false })
    useDiagramGraphStore.setState({
      currentArtifactId: 'diag_current',
      artifacts: [
        {
          id: 'diag_current',
          title: 'Auth sequence',
          visualType: 'sequence',
          prompt: 'Draw auth',
          createdAt: '2026-12-29T00:00:00.000Z',
          htmlRelPath: '.projectos/diagrams/diag_current.html',
        },
      ],
    })

    await useDiagramGraphStore.getState().generate('chat', {
      prompt: 'Draw a sequence diagram of bearer token refresh on 401',
      preserveComposerDraft: true,
    })

    expect(generateInput(generateDiagram).baseDiagramId).toBeUndefined()
  })

  it('skips baseDiagramId when the prompt explicitly asks for a new diagram', async () => {
    const generateDiagram = vi.fn(async () =>
      artifactFixture({ id: 'diag_brand_new', title: 'Login flowchart' }),
    )
    setupClient(generateDiagram)
    useDiagramGraphStore.setState({
      currentArtifactId: 'diag_current',
      artifacts: [
        {
          id: 'diag_current',
          title: 'Auth sequence',
          visualType: 'sequence',
          prompt: 'Draw auth',
          createdAt: '2026-12-29T00:00:00.000Z',
          htmlRelPath: '.projectos/diagrams/diag_current.html',
        },
      ],
    })

    await useDiagramGraphStore.getState().generate('overlay', {
      prompt: '再画一张 login flowchart',
    })

    expect(generateInput(generateDiagram).baseDiagramId).toBeUndefined()
  })

  it('refines the current diagram for both chat and overlay generate', async () => {
    const generateDiagram = vi.fn(async () => artifactFixture())
    setupClient(generateDiagram)
    useChatSessionStore.setState({ diagramGraphOpen: true })
    useDiagramGraphStore.setState({
      currentArtifactId: 'diag_current',
      composerDraft: 'keep overlay draft',
      artifacts: [
        {
          id: 'diag_current',
          title: 'Auth sequence',
          visualType: 'sequence',
          prompt: 'Draw auth',
          createdAt: '2026-12-29T00:00:00.000Z',
          htmlRelPath: '.projectos/diagrams/diag_current.html',
        },
      ],
    })

    await useDiagramGraphStore.getState().generate('chat', {
      prompt: 'Change the failure branch',
      preserveComposerDraft: true,
    })
    expect(generateInput(generateDiagram)).toEqual(
      expect.objectContaining({ baseDiagramId: 'diag_current' }),
    )
    expect(useDiagramGraphStore.getState().composerDraft).toBe('keep overlay draft')

    generateDiagram.mockClear()
    useDiagramGraphStore.setState({ currentArtifactId: 'diag_current' })
    await useDiagramGraphStore.getState().generate('overlay', {
      prompt: 'Change the failure branch',
    })
    expect(generateInput(generateDiagram)).toEqual(
      expect.objectContaining({ baseDiagramId: 'diag_current' }),
    )
  })

  it('keeps the fallback mock flag from generate results', async () => {
    const generateDiagram = vi.fn(async () =>
      artifactFixture({
        isFallbackMock: true,
        fallbackReason: 'no_live_model',
        title: 'Sample Diagram',
      }),
    )
    setupClient(generateDiagram)
    useDiagramGraphStore.setState({
      currentArtifactId: 'diag_current',
      artifacts: [
        {
          id: 'diag_current',
          title: 'Auth sequence',
          visualType: 'sequence',
          prompt: 'Draw auth',
          createdAt: '2026-12-29T00:00:00.000Z',
          htmlRelPath: '.projectos/diagrams/diag_current.html',
        },
      ],
    })

    const artifact = await useDiagramGraphStore.getState().generate('overlay', {
      prompt: 'Change the failure branch',
    })

    expect(artifact?.isFallbackMock).toBe(true)
    expect(useDiagramGraphStore.getState().artifacts[0]?.isFallbackMock).toBe(true)
  })
})
