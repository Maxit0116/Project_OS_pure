import { describe, expect, it } from 'vitest'
import {
  buildDiagramGraphSampleSnapshot,
  buildDiagramSampleArtifacts,
  buildDiagramSampleWireframePack,
} from './diagramGraphSampleData'
import { useDiagramGraphSampleStore } from './diagramGraphSampleStore'
import { useDiagramGraphStore } from '../../../state/diagramGraphStore'
import { useWireframePackStore } from '../../../state/wireframePackStore'

describe('diagramGraphSampleData', () => {
  it('covers every diagram visual type with HTML + notes', () => {
    const artifacts = buildDiagramSampleArtifacts()
    const types = new Set(artifacts.map((item) => item.visualType))
    expect(types.has('architecture')).toBe(true)
    expect(types.has('sequence')).toBe(true)
    expect(types.has('flowchart')).toBe(true)
    expect(types.has('data-flow')).toBe(true)
    expect(types.has('state')).toBe(true)
    for (const artifact of artifacts) {
      expect(artifact.html).toContain('<svg')
      expect(artifact.notes?.blocks.length).toBeGreaterThan(0)
    }
  })

  it('builds an in-memory ui-wireframe pack with screens', () => {
    const pack = buildDiagramSampleWireframePack()
    expect(pack.visualFamily).toBe('ui-wireframe')
    expect(pack.screens.length).toBeGreaterThanOrEqual(3)
    expect(pack.coverHtml).toContain('UI Wireframe Pack')
    expect(pack.screens.every((screen) => Boolean(screen.html))).toBe(true)
  })

  it('gallery focuses architecture; typed scenarios focus matching artifact', () => {
    const gallery = buildDiagramGraphSampleSnapshot('gallery')
    expect(gallery.focusArtifactId).toBe('diag_sample_architecture')
    expect(gallery.artifacts).toHaveLength(5)

    const sequence = buildDiagramGraphSampleSnapshot('sequence')
    expect(sequence.focusArtifactId).toBe('diag_sample_sequence')

    const wireframe = buildDiagramGraphSampleSnapshot('ui-wireframe')
    expect(wireframe.wireframePack?.id).toBeTruthy()
    expect(wireframe.artifacts).toHaveLength(0)
  })
})

describe('diagramGraphSampleStore', () => {
  it('injects gallery into diagramGraphStore and wireframe scenario into pack store', () => {
    useDiagramGraphSampleStore.getState().disable()
    useDiagramGraphSampleStore.getState().enable('gallery')
    expect(useDiagramGraphSampleStore.getState().enabled).toBe(true)
    expect(useDiagramGraphStore.getState().artifacts.length).toBe(5)
    expect(useDiagramGraphStore.getState().currentHtml).toContain('Architecture')
    expect(useDiagramGraphStore.getState().skillStatus?.installed).toBe(true)

    useDiagramGraphSampleStore.getState().setScenario('ui-wireframe')
    expect(useDiagramGraphStore.getState().surfaceMode).toBe('wireframe')
    expect(useWireframePackStore.getState().currentPack?.screens.length).toBeGreaterThan(0)

    useDiagramGraphSampleStore.getState().disable()
    expect(useDiagramGraphSampleStore.getState().enabled).toBe(false)
  })

  it('preserves wireframe surface + pack across applyToWorkbench remounts', () => {
    useDiagramGraphSampleStore.getState().disable()
    useWireframePackStore.getState().clear()
    useDiagramGraphSampleStore.getState().enable('gallery', { openOverlay: false })

    const pack = buildDiagramSampleWireframePack()
    useWireframePackStore.setState({
      packs: [
        {
          id: pack.id,
          title: pack.title,
          status: pack.status,
          version: pack.version,
          fidelity: pack.fidelity,
          featureId: pack.featureId ?? null,
          screenCount: pack.screens.length,
          createdAt: pack.createdAt,
          updatedAt: pack.updatedAt,
          prompt: pack.prompt,
        },
      ],
      currentPack: pack,
      currentScreenId: pack.screens[0]!.id,
      error: null,
      busy: false,
    })
    useDiagramGraphStore.setState({ surfaceMode: 'wireframe', typeHint: 'ui-wireframe' })

    useDiagramGraphSampleStore.getState().applyToWorkbench()
    expect(useDiagramGraphStore.getState().surfaceMode).toBe('wireframe')
    expect(useWireframePackStore.getState().currentPack?.id).toBe(pack.id)
    expect(useWireframePackStore.getState().currentScreenId).toBe(pack.screens[0]!.id)
  })
})
