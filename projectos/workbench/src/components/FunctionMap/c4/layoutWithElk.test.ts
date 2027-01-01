import { describe, expect, it, beforeEach } from 'vitest'
import {
  applyElkLayoutToDiagram,
  clearElkLayoutCacheForTests,
  expandIfCramped,
  layoutWithElk,
  peekElkLayoutCache,
  resetElkLayoutWorkerClientForTests,
  separateNodesForLabels,
} from './layoutWithElk'
import { horizontalGap } from './edgeLabelFit'
import { minNodeGap } from './orthogonalRoute'
import { BOUNDARY_PAD } from './boundaryFit'
import type { C4Diagram } from './types'

function sampleDiagram(): C4Diagram {
  return {
    level: 'container',
    nodes: [
      {
        id: 'web',
        shape: 'web_app',
        label: 'Web',
        sourceNodeId: 'web',
        position: { x: 80, y: 104 },
        width: 180,
        height: 96,
        elementType: 'container',
        level: 'container',
      },
      {
        id: 'api',
        shape: 'server',
        label: 'API',
        sourceNodeId: 'api',
        position: { x: 288, y: 104 },
        width: 180,
        height: 96,
        elementType: 'container',
        level: 'container',
      },
      {
        id: 'db',
        shape: 'database',
        label: 'DB',
        sourceNodeId: 'db',
        position: { x: 496, y: 104 },
        width: 160,
        height: 110,
        elementType: 'data_store',
        level: 'container',
      },
      {
        id: 'stripe',
        shape: 'external_system',
        label: 'Stripe',
        sourceNodeId: 'stripe',
        position: { x: 760, y: 120 },
        width: 180,
        height: 96,
        elementType: 'external_system',
        level: 'context',
      },
    ],
    edges: [
      {
        id: 'e1',
        source: 'web',
        target: 'api',
        relation: 'uses',
        label: 'Uses',
        technology: 'HTTPS',
      },
      {
        id: 'e2',
        source: 'api',
        target: 'db',
        relation: 'reads_from',
        label: 'Reads',
        technology: 'SQL',
      },
    ],
    boundaries: [
      {
        id: 'boundary_system',
        label: 'Demo',
        position: { x: 48, y: 48 },
        width: 640,
        height: 220,
      },
    ],
    bounds: { minX: 0, minY: 0, width: 1000, height: 400 },
  }
}

describe('layoutWithElk', () => {
  beforeEach(() => {
    clearElkLayoutCacheForTests()
    resetElkLayoutWorkerClientForTests()
  })

  it('repositions nodes and resizes the system boundary', async () => {
    const laidOut = await layoutWithElk(sampleDiagram())
    expect(laidOut.nodes).toHaveLength(4)
    expect(laidOut.boundaries).toHaveLength(1)
    const boundary = laidOut.boundaries[0]!
    expect(boundary.width).toBeGreaterThan(100)
    expect(boundary.height).toBeGreaterThan(100)
    const members = laidOut.nodes.filter((node) => node.id !== 'stripe')
    const minX = Math.min(...members.map((node) => node.position.x))
    const minY = Math.min(...members.map((node) => node.position.y))
    const maxX = Math.max(...members.map((node) => node.position.x + node.width))
    const maxY = Math.max(...members.map((node) => node.position.y + node.height))
    expect(boundary.position.x).toBeCloseTo(minX - BOUNDARY_PAD.left)
    expect(boundary.position.y).toBeCloseTo(minY - BOUNDARY_PAD.top)
    expect(boundary.width).toBeCloseTo(maxX - minX + BOUNDARY_PAD.left + BOUNDARY_PAD.right)
    expect(boundary.height).toBeCloseTo(maxY - minY + BOUNDARY_PAD.top + BOUNDARY_PAD.bottom)
    for (const node of laidOut.nodes) {
      expect(Number.isFinite(node.position.x)).toBe(true)
      expect(Number.isFinite(node.position.y)).toBe(true)
    }
  })

  it('keeps an unrelated code file listing on its matrix instead of restacking it', async () => {
    const nodes = Array.from({ length: 6 }, (_, index) => ({
      id: `file_${index}`,
      shape: 'code' as const,
      label: `file_${index}.ts`,
      sourceNodeId: `file_${index}`,
      position: {
        x: 80 + (index % 3) * 248,
        y: 100 + Math.floor(index / 3) * 124,
      },
      width: 220,
      height: 88,
      elementType: 'code_element' as const,
      level: 'code' as const,
    }))
    const diagram: C4Diagram = {
      level: 'code',
      nodes,
      edges: [],
      boundaries: [
        {
          id: 'boundary_files',
          label: 'Files',
          position: { x: 24, y: 24 },
          width: 900,
          height: 420,
        },
      ],
      bounds: { minX: 0, minY: 0, width: 1000, height: 500 },
    }
    await expect(applyElkLayoutToDiagram(diagram)).resolves.toEqual(diagram)
  })

  it('falls back to the input diagram when layout fails', async () => {
    const empty: C4Diagram = {
      level: 'context',
      nodes: [],
      edges: [],
      boundaries: [],
      bounds: { minX: 0, minY: 0, width: 800, height: 480 },
    }
    await expect(applyElkLayoutToDiagram(empty)).resolves.toEqual(empty)
  })

  it('expands cramped node clusters so gaps grow', () => {
    const cramped = sampleDiagram()
    // Force near-touching positions.
    cramped.nodes[0]!.position = { x: 0, y: 0 }
    cramped.nodes[1]!.position = { x: 190, y: 0 }
    cramped.nodes[2]!.position = { x: 380, y: 0 }
    cramped.nodes[3]!.position = { x: 560, y: 0 }
    const before = minNodeGap(
      cramped.nodes.map((node) => ({
        id: node.id,
        x: node.position.x,
        y: node.position.y,
        width: node.width,
        height: node.height,
      })),
    )
    const expanded = expandIfCramped(cramped)
    const after = minNodeGap(
      expanded.nodes.map((node) => ({
        id: node.id,
        x: node.position.x,
        y: node.position.y,
        width: node.width,
        height: node.height,
      })),
    )
    expect(before).toBeLessThan(72)
    expect(after).toBeGreaterThan(before)
  })

  it('increases vertical gap when edge labels exceed the horizontal channel', () => {
    const diagram: C4Diagram = {
      level: 'container',
      nodes: [
        {
          id: 'web',
          shape: 'web_app',
          label: 'Web',
          sourceNodeId: 'web',
          position: { x: 0, y: 40 },
          width: 180,
          height: 96,
          elementType: 'container',
          level: 'container',
        },
        {
          id: 'api',
          shape: 'server',
          label: 'API',
          sourceNodeId: 'api',
          position: { x: 230, y: 40 },
          width: 180,
          height: 96,
          elementType: 'container',
          level: 'container',
        },
      ],
      edges: [
        {
          id: 'e1',
          source: 'web',
          target: 'api',
          relation: 'uses',
          label: 'Gets account information from authentication gateway',
          technology: 'JSON/HTTPS',
        },
      ],
      boundaries: [],
      bounds: { minX: 0, minY: 0, width: 500, height: 200 },
    }
    const beforeH = horizontalGap(
      {
        id: 'web',
        x: 0,
        y: 40,
        width: 180,
        height: 96,
      },
      {
        id: 'api',
        x: 230,
        y: 40,
        width: 180,
        height: 96,
      },
    )
    const separated = separateNodesForLabels(diagram)
    const web = separated.nodes.find((node) => node.id === 'web')!
    const api = separated.nodes.find((node) => node.id === 'api')!
    const afterH = horizontalGap(
      {
        id: web.id,
        x: web.position.x,
        y: web.position.y,
        width: web.width,
        height: web.height,
      },
      {
        id: api.id,
        x: api.position.x,
        y: api.position.y,
        width: api.width,
        height: api.height,
      },
    )
    // Side-by-side endpoints: widen the corridor so a centered mid-edge
    // label fits without covering either node.
    expect(beforeH).toBe(50)
    expect(afterH).toBeGreaterThan(beforeH)
  })

  it('returns cached coordinates on repeat layout without recomputing ELK', async () => {
    const diagram = sampleDiagram()
    const first = await applyElkLayoutToDiagram(diagram)
    const syncedPeek = peekElkLayoutCache(diagram)
    expect(syncedPeek).not.toBeNull()
    expect(syncedPeek!.nodes.map((node) => ({ id: node.id, position: node.position }))).toEqual(
      first.nodes.map((node) => ({ id: node.id, position: node.position })),
    )
    const t0 = performance.now()
    const second = await applyElkLayoutToDiagram(diagram)
    const elapsed = performance.now() - t0
    expect(second.nodes.map((node) => node.position)).toEqual(
      first.nodes.map((node) => node.position),
    )
    expect(elapsed).toBeLessThan(20)
  })
})
