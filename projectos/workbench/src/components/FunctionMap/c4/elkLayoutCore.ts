import ELK, { type ElkNode } from 'elkjs/lib/elk.bundled.js'
import type { C4Boundary, C4Diagram, C4DiagramNode } from './types'
import { BOUNDARY_PAD, fitBoundaryToMemberNodes } from './boundaryFit'
import { computeBounds, emptyBounds } from './diagramShared'

const elk = new ELK()

export async function runElkLayoutCore(diagram: C4Diagram): Promise<C4Diagram> {
  const nodeById = new Map(diagram.nodes.map((node) => [node.id, node]))
  const boundary = diagram.boundaries[0]

  const insideIds = new Set<string>()
  if (boundary) {
    for (const node of diagram.nodes) {
      const inside =
        node.position.x >= boundary.position.x &&
        node.position.y >= boundary.position.y &&
        node.position.x + node.width <=
          boundary.position.x + boundary.width + 1 &&
        node.position.y + node.height <=
          boundary.position.y + boundary.height + 1
      if (inside) insideIds.add(node.id)
    }
    if (insideIds.size === 0) {
      for (const node of diagram.nodes) {
        if (
          node.elementType !== 'external_system' &&
          node.elementType !== 'person' &&
          (node.level === 'container' ||
            node.level === 'component' ||
            node.level === 'code' ||
            node.elementType === 'data_store' ||
            node.elementType === 'container' ||
            node.elementType === 'component')
        ) {
          insideIds.add(node.id)
        }
      }
    }
  }

  const outsideNodes = boundary
    ? diagram.nodes.filter((node) => !insideIds.has(node.id))
    : diagram.nodes
  const insideNodes = boundary
    ? diagram.nodes.filter((node) => insideIds.has(node.id))
    : []

  const graph: ElkNode = {
    id: 'root',
    layoutOptions: {
      'elk.algorithm': 'layered',
      'elk.direction': 'RIGHT',
      'elk.edgeRouting': 'ORTHOGONAL',
      'elk.spacing.nodeNode': '100',
      'elk.layered.spacing.nodeNodeBetweenLayers': '160',
      'elk.spacing.edgeNode': '48',
      'elk.spacing.edgeEdge': '28',
      'elk.padding': '[top=40,left=40,bottom=40,right=40]',
      'elk.hierarchyHandling': 'INCLUDE_CHILDREN',
      'elk.layered.nodePlacement.strategy': 'NETWORK_SIMPLEX',
    },
    children: [],
    edges: diagram.edges.map((edge) => ({
      id: edge.id,
      sources: [edge.source],
      targets: [edge.target],
    })),
  }

  if (boundary && insideNodes.length > 0) {
    graph.children!.push({
      id: boundary.id,
      labels: [{ text: boundary.label }],
      layoutOptions: {
        'elk.padding': `[top=${BOUNDARY_PAD.top},left=${BOUNDARY_PAD.left},bottom=${BOUNDARY_PAD.bottom},right=${BOUNDARY_PAD.right}]`,
        'elk.spacing.nodeNode': '88',
        'elk.layered.spacing.nodeNodeBetweenLayers': '120',
        'elk.spacing.edgeNode': '40',
        'elk.edgeRouting': 'ORTHOGONAL',
      },
      children: insideNodes.map((node) => elkLeaf(node)),
    })
    for (const node of outsideNodes) {
      graph.children!.push(elkLeaf(node))
    }
  } else {
    for (const node of diagram.nodes) {
      graph.children!.push(elkLeaf(node))
    }
  }

  const result = await elk.layout(graph)
  const positions = new Map<string, { x: number; y: number }>()
  const collect = (elkNode: ElkNode, ox: number, oy: number) => {
    const x = ox + (elkNode.x ?? 0)
    const y = oy + (elkNode.y ?? 0)
    if (elkNode.id !== 'root' && nodeById.has(elkNode.id)) {
      positions.set(elkNode.id, { x, y })
    }
    for (const child of elkNode.children ?? []) {
      collect(child, elkNode.id === 'root' ? 0 : x, elkNode.id === 'root' ? 0 : y)
    }
  }
  collect(result, 0, 0)

  const placedNodes: C4DiagramNode[] = diagram.nodes.map((node) => {
    const position = positions.get(node.id)
    return position ? { ...node, position } : node
  })

  let boundaries: C4Boundary[] = []
  if (boundary) {
    const insidePlaced = placedNodes.filter((node) => insideIds.has(node.id))
    boundaries =
      insidePlaced.length > 0
        ? [fitBoundaryToMemberNodes(boundary, insidePlaced)]
        : [boundary]
  }

  const frame = [...placedNodes, ...boundaries]
  return {
    ...diagram,
    nodes: placedNodes,
    boundaries,
    bounds: frame.length > 0 ? computeBounds(frame) : emptyBounds(),
  }
}

function elkLeaf(node: C4DiagramNode): ElkNode {
  return {
    id: node.id,
    width: node.width,
    height: node.height,
    labels: [{ text: node.label }],
  }
}