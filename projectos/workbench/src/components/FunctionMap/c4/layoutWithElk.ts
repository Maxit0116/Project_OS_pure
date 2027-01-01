import type { C4Diagram } from './types'
import { fitBoundaryToMemberNodes } from './boundaryFit'
import { computeBounds, emptyBounds } from './diagramShared'
import { fitEdgeLabel, horizontalGap, verticalGap } from './edgeLabelFit'
import { formatC4EdgeLabel } from '../edgePresentation'
import { minNodeGap, type RouteRect } from './orthogonalRoute'
import { runElkLayoutCore } from './elkLayoutCore'
import { layoutWithElkViaWorker } from './layoutWithElkWorkerClient'
import {
  peekElkLayoutCache,
  storeElkLayoutCache,
} from './layoutCache'
import {
  noteOpenLatencyElkLayout,
  safePerformanceNow,
} from '../../../state/openLatencyTelemetry'

export { peekElkLayoutCache, clearElkLayoutCacheForTests } from './layoutCache'
export { resetElkLayoutWorkerClientForTests } from './layoutWithElkWorkerClient'

/** Target clear gap between node boxes after layout (room for labels + bends). */
const TARGET_NODE_GAP = 96

/**
 * Re-layout a C4 diagram with ELK hierarchical packing + orthogonal routing space.
 * Falls back to the input diagram (grid positions) on failure.
 */
export async function applyElkLayoutToDiagram(
  diagram: C4Diagram,
): Promise<C4Diagram> {
  if (diagram.nodes.length === 0) return diagram
  if (isUnrelatedCodeListing(diagram)) return diagram

  const cached = peekElkLayoutCache(diagram)
  if (cached) {
    noteOpenLatencyElkLayout(0)
    return cached
  }

  const startedAt = safePerformanceNow()
  try {
    const elkLaidOut = await layoutWithElkViaWorker(diagram)
    const laidOut = separateNodesForLabels(expandIfCramped(elkLaidOut))
    storeElkLayoutCache(diagram, laidOut)
    noteOpenLatencyElkLayout(safePerformanceNow() - startedAt)
    return laidOut
  } catch {
    const laidOut = separateNodesForLabels(expandIfCramped(diagram))
    noteOpenLatencyElkLayout(safePerformanceNow() - startedAt)
    return laidOut
  }
}

export async function layoutWithElk(diagram: C4Diagram): Promise<C4Diagram> {
  return runElkLayoutCore(diagram)
}

/**
 * If nodes are still closer than TARGET_NODE_GAP, uniformly expand around the
 * centroid so orthogonal edges and labels have breathing room.
 */
export function expandIfCramped(diagram: C4Diagram): C4Diagram {
  if (diagram.nodes.length < 2) return diagram

  const rects: RouteRect[] = diagram.nodes.map((node) => ({
    id: node.id,
    x: node.position.x,
    y: node.position.y,
    width: node.width,
    height: node.height,
    shape: node.shape,
  }))
  const gap = minNodeGap(rects)
  if (gap >= TARGET_NODE_GAP) return diagram

  const scale = Math.min(2.2, Math.max(1.15, (TARGET_NODE_GAP + 24) / Math.max(gap, 12)))
  const cx =
    diagram.nodes.reduce((sum, node) => sum + node.position.x + node.width / 2, 0) /
    diagram.nodes.length
  const cy =
    diagram.nodes.reduce((sum, node) => sum + node.position.y + node.height / 2, 0) /
    diagram.nodes.length

  const nodes = diagram.nodes.map((node) => {
    const nx = node.position.x + node.width / 2
    const ny = node.position.y + node.height / 2
    return {
      ...node,
      position: {
        x: cx + (nx - cx) * scale - node.width / 2,
        y: cy + (ny - cy) * scale - node.height / 2,
      },
    }
  })

  const boundaries = diagram.boundaries.map((boundary) => {
    const bx = boundary.position.x + boundary.width / 2
    const by = boundary.position.y + boundary.height / 2
    const width = boundary.width * scale
    const height = boundary.height * scale
    return {
      ...boundary,
      position: {
        x: cx + (bx - cx) * scale - width / 2,
        y: cy + (by - cy) * scale - height / 2,
      },
      width,
      height,
    }
  })

  if (boundaries.length === 1) {
    const boundary = boundaries[0]!
    const inside = nodes.filter((node) => {
      const nc = {
        x: node.position.x + node.width / 2,
        y: node.position.y + node.height / 2,
      }
      return (
        nc.x >= boundary.position.x &&
        nc.x <= boundary.position.x + boundary.width &&
        nc.y >= boundary.position.y &&
        nc.y <= boundary.position.y + boundary.height
      )
    })
    if (inside.length > 0) {
      boundaries[0] = fitBoundaryToMemberNodes(boundary, inside)
    }
  }

  const frame = [...nodes, ...boundaries]
  return {
    ...diagram,
    nodes,
    boundaries,
    bounds: frame.length > 0 ? computeBounds(frame) : emptyBounds(),
  }
}

/**
 * When an edge label needs a clear corridor, push endpoints apart:
 * - vertically (for wrap / detour lanes)
 * - horizontally (so the mid segment can host a centered label without
 *   covering either node or sibling wires)
 */
export function separateNodesForLabels(diagram: C4Diagram): C4Diagram {
  if (diagram.nodes.length < 2 || diagram.edges.length === 0) return diagram

  const positions = new Map(
    diagram.nodes.map((node) => [node.id, { ...node.position }]),
  )
  const sizeById = new Map(
    diagram.nodes.map((node) => [
      node.id,
      { width: node.width, height: node.height },
    ]),
  )

  let changed = false
  for (let pass = 0; pass < 4; pass += 1) {
    let passChanged = false
    for (const edge of diagram.edges) {
      const sourcePos = positions.get(edge.source)
      const targetPos = positions.get(edge.target)
      const sourceSize = sizeById.get(edge.source)
      const targetSize = sizeById.get(edge.target)
      if (!sourcePos || !targetPos || !sourceSize || !targetSize) continue

      const sourceNode = diagram.nodes.find((node) => node.id === edge.source)
      const targetNode = diagram.nodes.find((node) => node.id === edge.target)
      const sourceRect: RouteRect = {
        id: edge.source,
        x: sourcePos.x,
        y: sourcePos.y,
        width: sourceSize.width,
        height: sourceSize.height,
        shape: sourceNode?.shape,
      }
      const targetRect: RouteRect = {
        id: edge.target,
        x: targetPos.x,
        y: targetPos.y,
        width: targetSize.width,
        height: targetSize.height,
        shape: targetNode?.shape,
      }
      const labelText = formatC4EdgeLabel(
        edge.label,
        edge.technology,
        edge.relation,
      )
      if (!labelText) continue

      const fit = fitEdgeLabel(labelText, sourceRect, targetRect)
      const hGap = horizontalGap(sourceRect, targetRect)
      const vGap = verticalGap(sourceRect, targetRect)
      const sourceCenterX = sourceRect.x + sourceRect.width / 2
      const targetCenterX = targetRect.x + targetRect.width / 2
      const sourceCenterY = sourceRect.y + sourceRect.height / 2
      const targetCenterY = targetRect.y + targetRect.height / 2

      const neededH = fit.boxWidth + 72
      if (hGap > 0 && hGap < neededH) {
        const delta = neededH - hGap
        if (targetCenterX >= sourceCenterX) {
          targetPos.x += delta
        } else {
          sourcePos.x += delta
        }
        passChanged = true
        changed = true
        continue
      }

      const neededV = Math.max(
        fit.requestedVerticalGap,
        fit.boxHeight + 56,
        fit.needsVerticalSeparation ? fit.boxHeight + 72 : 0,
      )
      if (neededV > 0 && vGap < neededV) {
        const delta = neededV - vGap
        if (targetCenterY >= sourceCenterY) {
          targetPos.y += delta
        } else {
          sourcePos.y += delta
        }
        passChanged = true
        changed = true
      }
    }
    if (!passChanged) break
  }

  if (resolveNodeOverlaps(positions, sizeById, NODE_CLEARANCE)) changed = true

  if (!changed) return diagram

  const nodes = diagram.nodes.map((node) => {
    const position = positions.get(node.id)
    return position ? { ...node, position } : node
  })

  const boundaries =
    diagram.boundaries.length === 1
      ? (() => {
          const boundary = diagram.boundaries[0]!
          const inside = nodes.filter((node) => {
            const prev = diagram.nodes.find((candidate) => candidate.id === node.id)
            if (!prev) return false
            const wasInside =
              prev.position.x + prev.width / 2 >= boundary.position.x &&
              prev.position.x + prev.width / 2 <=
                boundary.position.x + boundary.width &&
              prev.position.y + prev.height / 2 >= boundary.position.y &&
              prev.position.y + prev.height / 2 <=
                boundary.position.y + boundary.height
            return wasInside
          })
          if (inside.length === 0) return diagram.boundaries
          return [fitBoundaryToMemberNodes(boundary, inside)]
        })()
      : diagram.boundaries

  const frame = [...nodes, ...boundaries]
  return {
    ...diagram,
    nodes,
    boundaries,
    bounds: frame.length > 0 ? computeBounds(frame) : emptyBounds(),
  }
}

/** The least space kept between two boxes once the layout has moved one of them. */
const NODE_CLEARANCE = 40

export function resolveNodeOverlaps(
  positions: Map<string, { x: number; y: number }>,
  sizes: Map<string, { width: number; height: number }>,
  clearance: number,
): boolean {
  const ids = [...positions.keys()].filter((id) => sizes.has(id))
  let moved = false
  for (let pass = 0; pass < ids.length * 2; pass += 1) {
    let changed = false
    const order = [...ids].sort(
      (a, b) => positions.get(a)!.y - positions.get(b)!.y || positions.get(a)!.x - positions.get(b)!.x,
    )
    for (let i = 0; i < order.length; i += 1) {
      for (let j = i + 1; j < order.length; j += 1) {
        const a = order[i]!
        const b = order[j]!
        const pa = positions.get(a)!
        const pb = positions.get(b)!
        const sa = sizes.get(a)!
        const sb = sizes.get(b)!
        const sideBySide = pa.x + sa.width + clearance <= pb.x || pb.x + sb.width + clearance <= pa.x
        if (sideBySide) continue
        const clearY = pa.y + sa.height + clearance
        if (pb.y < clearY) {
          pb.y = clearY
          changed = true
          moved = true
        }
      }
    }
    if (!changed) break
  }
  return moved
}

function isUnrelatedCodeListing(diagram: C4Diagram): boolean {
  if (diagram.level !== 'code' || diagram.nodes.length === 0) return false
  const ids = new Set(diagram.nodes.map((node) => node.id))
  return !diagram.edges.some(
    (edge) => ids.has(edge.source) && ids.has(edge.target) && edge.source !== edge.target,
  )
}