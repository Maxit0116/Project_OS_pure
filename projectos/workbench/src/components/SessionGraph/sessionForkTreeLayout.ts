import type { SessionGraphModel, SessionGraphNode } from '@contracts/index'
import {
  SESSION_NODE_WIDTH,
  estimateSessionNodeHeight,
  type SessionGraphLayout,
  type SessionGraphLayoutExtraNode,
} from './sessionGraphNodeMetrics'
import {
  SESSION_FORK_ASIDE_GAP,
  SESSION_FORK_BELOW_GAP,
  SESSION_NODE_CLEARANCE,
} from './sessionForkLayout'

const SESSION_NODE_HEIGHT_FALLBACK = estimateSessionNodeHeight(1)

/** Outer padding around the packed forest. */
export const SESSION_GRAPH_LAYOUT_PAD = 24
/** Gap between disconnected trees / workspace nodes. */
export const SESSION_GRAPH_TREE_GAP = 72
/** Soft wrap width so a forest stays scannable instead of one endless row. */
export const SESSION_GRAPH_FOREST_MAX_ROW = 1280

interface PackedBox {
  positions: Record<string, { x: number; y: number }>
  width: number
  height: number
}

interface LayoutHeights {
  [id: string]: number
}

function nodeHeight(
  node: SessionGraphNode,
  heights: LayoutHeights,
): number {
  return heights[node.id] ?? estimateSessionNodeHeight(node.stripCount)
}

function shiftPositions(
  positions: Record<string, { x: number; y: number }>,
  dx: number,
  dy: number,
): Record<string, { x: number; y: number }> {
  const next: Record<string, { x: number; y: number }> = {}
  for (const [id, point] of Object.entries(positions)) {
    next[id] = { x: point.x + dx, y: point.y + dy }
  }
  return next
}

function boxesOverlap(
  ax: number,
  ay: number,
  aw: number,
  ah: number,
  bx: number,
  by: number,
  bw: number,
  bh: number,
  gap: number,
): boolean {
  return (
    ax < bx + bw + gap &&
    ax + aw + gap > bx &&
    ay < by + bh + gap &&
    ay + ah + gap > by
  )
}

function packedOverlapPushDown(
  packed: PackedBox,
  dx: number,
  dy: number,
  placed: Record<string, { x: number; y: number }>,
  heights: LayoutHeights,
): number {
  let push = 0
  for (const [id, point] of Object.entries(packed.positions)) {
    const x = point.x + dx
    const y = point.y + dy
    const height = heights[id] ?? SESSION_NODE_HEIGHT_FALLBACK
    for (const [placedId, placedPoint] of Object.entries(placed)) {
      if (placedId === id) continue
      const placedHeight = heights[placedId] ?? SESSION_NODE_HEIGHT_FALLBACK
      if (
        !boxesOverlap(
          x,
          y,
          SESSION_NODE_WIDTH,
          height,
          placedPoint.x,
          placedPoint.y,
          SESSION_NODE_WIDTH,
          placedHeight,
          SESSION_NODE_CLEARANCE,
        )
      ) {
        continue
      }
      push = Math.max(
        push,
        placedPoint.y + placedHeight + SESSION_NODE_CLEARANCE - y,
      )
    }
  }
  return push
}

function packedOverlapPushUp(
  packed: PackedBox,
  dx: number,
  dy: number,
  placed: Record<string, { x: number; y: number }>,
  heights: LayoutHeights,
): number {
  let push = 0
  for (const [id, point] of Object.entries(packed.positions)) {
    const x = point.x + dx
    const y = point.y + dy
    const height = heights[id] ?? SESSION_NODE_HEIGHT_FALLBACK
    for (const [placedId, placedPoint] of Object.entries(placed)) {
      if (placedId === id) continue
      const placedHeight = heights[placedId] ?? SESSION_NODE_HEIGHT_FALLBACK
      if (
        !boxesOverlap(
          x,
          y,
          SESSION_NODE_WIDTH,
          height,
          placedPoint.x,
          placedPoint.y,
          SESSION_NODE_WIDTH,
          placedHeight,
          SESSION_NODE_CLEARANCE,
        )
      ) {
        continue
      }
      push = Math.max(push, y + height + SESSION_NODE_CLEARANCE - placedPoint.y)
    }
  }
  return push
}

function clearPackedYDown(
  packed: PackedBox,
  dx: number,
  startY: number,
  placed: Record<string, { x: number; y: number }>,
  heights: LayoutHeights,
): number {
  let y = Math.max(0, startY)
  for (let pass = 0; pass < 16; pass++) {
    const push = packedOverlapPushDown(packed, dx, y, placed, heights)
    if (push <= 0) break
    y += push
  }
  return y
}

function closestClearPackedY(
  packed: PackedBox,
  dx: number,
  alignedY: number,
  placed: Record<string, { x: number; y: number }>,
  heights: LayoutHeights,
): number {
  const downY = clearPackedYDown(packed, dx, alignedY, placed, heights)
  let upY = Math.max(0, alignedY)
  for (let pass = 0; pass < 16; pass++) {
    const push = packedOverlapPushUp(packed, dx, upY, placed, heights)
    if (push <= 0) break
    upY -= push
    if (upY < 0) {
      upY = 0
      break
    }
  }
  if (packedOverlapPushDown(packed, dx, upY, placed, heights) > 0) return downY
  const downDelta = Math.abs(downY - alignedY)
  const upDelta = Math.abs(upY - alignedY)
  return upDelta < downDelta ? upY : downY
}

function childrenByParent(
  nodes: readonly SessionGraphNode[],
): Map<string, SessionGraphNode[]> {
  const ids = new Set(nodes.map((node) => node.id))
  const map = new Map<string, SessionGraphNode[]>()
  for (const node of nodes) {
    if (!node.parentId || !ids.has(node.parentId) || node.parentId === node.id) {
      continue
    }
    const list = map.get(node.parentId) ?? []
    list.push(node)
    map.set(node.parentId, list)
  }
  return map
}

function collectRoots(nodes: readonly SessionGraphNode[]): SessionGraphNode[] {
  const ids = new Set(nodes.map((node) => node.id))
  const roots: SessionGraphNode[] = []

  for (const node of nodes) {
    const parentMissing = !node.parentId || !ids.has(node.parentId)
    if (parentMissing) roots.push(node)
  }

  // Cycles or detached descendants still need a root so every card is placed.
  const childMap = childrenByParent(nodes)
  const reachable = new Set<string>()
  const walk = (id: string) => {
    if (reachable.has(id)) return
    reachable.add(id)
    for (const child of childMap.get(id) ?? []) walk(child.id)
  }
  for (const root of roots) walk(root.id)
  for (const node of nodes) {
    if (!reachable.has(node.id)) roots.push(node)
  }

  return roots
}

function sortedAsideKids(
  kids: readonly SessionGraphNode[],
  parentHeight: number,
): SessionGraphNode[] {
  return kids
    .filter((child) => child.forkLayout === 'aside')
    .sort((a, b) => {
      const ay = a.forkAnchorOffsetY ?? parentHeight / 2
      const by = b.forkAnchorOffsetY ?? parentHeight / 2
      return ay - by || a.id.localeCompare(b.id)
    })
}

function packedExtent(
  positions: Record<string, { x: number; y: number }>,
  heights: LayoutHeights,
): { width: number; height: number } {
  let width = SESSION_NODE_WIDTH
  let height = 0
  for (const [id, point] of Object.entries(positions)) {
    width = Math.max(width, point.x + SESSION_NODE_WIDTH)
    height = Math.max(height, point.y + (heights[id] ?? SESSION_NODE_HEIGHT_FALLBACK))
  }
  return { width, height }
}

function placeAsideKids(
  parentPos: { x: number; y: number },
  parentHeight: number,
  asideKids: readonly SessionGraphNode[],
  positions: Record<string, { x: number; y: number }>,
  heights: LayoutHeights,
  childMap: Map<string, SessionGraphNode[]>,
  ancestry: Set<string>,
): void {
  const asideRailStep = SESSION_NODE_WIDTH + SESSION_FORK_ASIDE_GAP
  const asideRailX = parentPos.x + asideRailStep
  const railJumpPenalty = SESSION_NODE_WIDTH

  for (const child of asideKids) {
    const packed = layoutSessionTree(child, childMap, heights, ancestry)
    const childHeight = nodeHeight(child, heights)
    const anchor =
      typeof child.forkAnchorOffsetY === 'number'
        ? child.forkAnchorOffsetY
        : parentHeight / 2
    const alignedY = Math.max(0, parentPos.y + anchor - childHeight / 2)
    const parentRailY = clearPackedYDown(
      packed,
      asideRailX,
      alignedY,
      positions,
      heights,
    )
    const parentDisplacement = Math.abs(
      parentRailY + childHeight / 2 - (parentPos.y + anchor),
    )
    let bestX = asideRailX
    let bestY = parentRailY
    let bestScore = parentDisplacement

    if (parentDisplacement > childHeight) {
      const railX = asideRailX + asideRailStep
      const railY = closestClearPackedY(
        packed,
        railX,
        alignedY,
        positions,
        heights,
      )
      const displacement = Math.abs(
        railY + childHeight / 2 - (parentPos.y + anchor),
      )
      const score = displacement + railJumpPenalty
      if (score + 0.5 < bestScore) {
        bestX = railX
        bestY = railY
        bestScore = score
      }
    }

    Object.assign(positions, shiftPositions(packed.positions, bestX, bestY))
  }
}

function layoutSessionTree(
  root: SessionGraphNode,
  childMap: Map<string, SessionGraphNode[]>,
  heights: LayoutHeights,
  ancestry: Set<string>,
): PackedBox {
  if (ancestry.has(root.id)) {
    return {
      positions: { [root.id]: { x: 0, y: 0 } },
      width: SESSION_NODE_WIDTH,
      height: nodeHeight(root, heights),
    }
  }

  const nextAncestry = new Set(ancestry)
  nextAncestry.add(root.id)

  const parentHeight = nodeHeight(root, heights)
  const positions: Record<string, { x: number; y: number }> = {
    [root.id]: { x: 0, y: 0 },
  }
  const kids = childMap.get(root.id) ?? []
  const asideKids = sortedAsideKids(kids, parentHeight)
  const belowKids = kids.filter((child) => child.forkLayout !== 'aside')

  // Mainline stays directly under the parent so below edges remain short.
  // Descendant asides are packed with that mainline before this node's asides,
  // which keeps a nested aside on its source row when the slot is free.
  if (belowKids.length > 0) {
    let belowY = parentHeight + SESSION_FORK_BELOW_GAP
    for (const child of belowKids) {
      const packed = layoutSessionTree(child, childMap, heights, nextAncestry)
      Object.assign(positions, shiftPositions(packed.positions, 0, belowY))
      belowY += packed.height + SESSION_FORK_BELOW_GAP
    }
  }

  placeAsideKids(
    { x: 0, y: 0 },
    parentHeight,
    asideKids,
    positions,
    heights,
    childMap,
    nextAncestry,
  )

  const extent = packedExtent(positions, heights)
  return {
    positions,
    width: extent.width,
    height: extent.height,
  }
}

function packBoxes(
  boxes: Array<PackedBox & { id: string }>,
): { positions: Record<string, { x: number; y: number }>; width: number; height: number } {
  const positions: Record<string, { x: number; y: number }> = {}
  let cursorX = SESSION_GRAPH_LAYOUT_PAD
  let cursorY = SESSION_GRAPH_LAYOUT_PAD
  let rowHeight = 0
  let maxRight = SESSION_GRAPH_LAYOUT_PAD
  let maxBottom = SESSION_GRAPH_LAYOUT_PAD

  for (const box of boxes) {
    if (
      cursorX > SESSION_GRAPH_LAYOUT_PAD &&
      cursorX + box.width > SESSION_GRAPH_FOREST_MAX_ROW
    ) {
      cursorX = SESSION_GRAPH_LAYOUT_PAD
      cursorY += rowHeight + SESSION_GRAPH_TREE_GAP
      rowHeight = 0
    }
    Object.assign(positions, shiftPositions(box.positions, cursorX, cursorY))
    maxRight = Math.max(maxRight, cursorX + box.width)
    maxBottom = Math.max(maxBottom, cursorY + box.height)
    cursorX += box.width + SESSION_GRAPH_TREE_GAP
    rowHeight = Math.max(rowHeight, box.height)
  }

  return {
    positions,
    width: maxRight + SESSION_GRAPH_LAYOUT_PAD,
    height: maxBottom + SESSION_GRAPH_LAYOUT_PAD,
  }
}

/**
 * Default Sessions canvas layout:
 * below forks stay on the parent mainline, aside forks sit in the right rail
 * aligned to their source row, then disconnected trees are packed into a forest.
 * A blocked aside may step one rail outward when that slot stays closer to its
 * source row than sliding down the parent rail.
 */
export function layoutSessionForkForest(
  model: SessionGraphModel,
  extras: SessionGraphLayoutExtraNode[] = [],
  heightOverrides: LayoutHeights = {},
): SessionGraphLayout {
  const heights: LayoutHeights = { ...heightOverrides }
  for (const node of model.nodes) {
    if (!(node.id in heights)) {
      heights[node.id] = estimateSessionNodeHeight(node.stripCount)
    }
  }
  for (const extra of extras) {
    heights[extra.id] = extra.height
  }

  if (model.nodes.length === 0 && extras.length === 0) {
    return { width: 0, height: 0, positions: {}, heights: {} }
  }

  const childMap = childrenByParent(model.nodes)
  const roots = collectRoots(model.nodes).sort((a, b) => {
    return b.lastUpdatedAt.localeCompare(a.lastUpdatedAt) || a.id.localeCompare(b.id)
  })

  const boxes: Array<PackedBox & { id: string }> = []
  for (const extra of extras) {
    boxes.push({
      id: extra.id,
      positions: { [extra.id]: { x: 0, y: 0 } },
      width: extra.width,
      height: extra.height,
    })
  }
  for (const root of roots) {
    boxes.push({
      id: root.id,
      ...layoutSessionTree(root, childMap, heights, new Set()),
    })
  }

  const packed = packBoxes(boxes)
  return {
    width: packed.width,
    height: packed.height,
    positions: packed.positions,
    heights,
  }
}
