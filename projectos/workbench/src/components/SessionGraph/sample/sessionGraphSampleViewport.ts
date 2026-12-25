/**
 * DEV-ONLY camera helper for the Session Graph sample.
 * Delete with `sample/` before shipping.
 *
 * The default Sessions canvas starts at the top-left of the world. Sample
 * forests put unbranched cards there, so opening the sample must fit the
 * branched trees instead of leaving them below the fold.
 */
import type { SessionGraphLayout } from '../layoutSessionGraph'
import { SESSION_NODE_WIDTH } from '../layoutSessionGraph'

export const SESSION_GRAPH_SAMPLE_VIEWPORT_PAD = 36
export const SESSION_GRAPH_SAMPLE_MIN_SCALE = 0.45
export const SESSION_GRAPH_SAMPLE_MAX_SCALE = 1

export interface SessionGraphSampleViewport {
  x: number
  y: number
  scale: number
}

interface Bounds {
  minX: number
  minY: number
  maxX: number
  maxY: number
}

function collectBounds(
  ids: readonly string[],
  layout: SessionGraphLayout,
  nodeWidth: number,
): Bounds | null {
  let minX = Number.POSITIVE_INFINITY
  let minY = Number.POSITIVE_INFINITY
  let maxX = Number.NEGATIVE_INFINITY
  let maxY = Number.NEGATIVE_INFINITY
  for (const id of ids) {
    const position = layout.positions[id]
    if (!position) continue
    const height = layout.heights[id] ?? 90
    minX = Math.min(minX, position.x)
    minY = Math.min(minY, position.y)
    maxX = Math.max(maxX, position.x + nodeWidth)
    maxY = Math.max(maxY, position.y + height)
  }
  if (!Number.isFinite(minX) || !Number.isFinite(minY)) return null
  return { minX, minY, maxX, maxY }
}

function scaleToFit(bounds: Bounds, canvasWidth: number, canvasHeight: number): number {
  const width = Math.max(1, bounds.maxX - bounds.minX)
  const height = Math.max(1, bounds.maxY - bounds.minY)
  return Math.min(
    (canvasWidth - SESSION_GRAPH_SAMPLE_VIEWPORT_PAD * 2) / width,
    (canvasHeight - SESSION_GRAPH_SAMPLE_VIEWPORT_PAD * 2) / height,
  )
}

function viewportForBounds(
  bounds: Bounds,
  canvasWidth: number,
  canvasHeight: number,
  scale: number,
): SessionGraphSampleViewport {
  const width = Math.max(1, bounds.maxX - bounds.minX) * scale
  const height = Math.max(1, bounds.maxY - bounds.minY) * scale
  return {
    x: (canvasWidth - width) / 2 - bounds.minX * scale,
    y: (canvasHeight - height) / 2 - bounds.minY * scale,
    scale,
  }
}

export function largestSessionGraphComponentIds(
  nodeIds: readonly string[],
  edges: readonly { source: string; target: string }[],
): string[] {
  const parent = new Map<string, string>()
  for (const id of nodeIds) parent.set(id, id)
  const find = (id: string): string => {
    const current = parent.get(id) ?? id
    if (current === id) return id
    const root = find(current)
    parent.set(id, root)
    return root
  }
  const union = (a: string, b: string) => {
    const rootA = find(a)
    const rootB = find(b)
    if (rootA !== rootB) parent.set(rootA, rootB)
  }
  for (const edge of edges) {
    if (!parent.has(edge.source) || !parent.has(edge.target)) continue
    union(edge.source, edge.target)
  }
  const groups = new Map<string, string[]>()
  for (const id of nodeIds) {
    const root = find(id)
    const list = groups.get(root) ?? []
    list.push(id)
    groups.set(root, list)
  }
  let largest: string[] = []
  for (const group of groups.values()) {
    if (group.length > largest.length) largest = group
  }
  return largest.length > 0 ? largest : [...nodeIds]
}

export function fitSessionGraphSampleViewport(input: {
  layout: SessionGraphLayout
  canvasWidth: number
  canvasHeight: number
  nodeIds: readonly string[]
  edges: readonly { source: string; target: string }[]
  nodeWidth?: number
}): SessionGraphSampleViewport {
  const nodeWidth = input.nodeWidth ?? SESSION_NODE_WIDTH
  const fallback = { x: 32, y: 32, scale: 1 }
  if (input.canvasWidth < 40 || input.canvasHeight < 40) return fallback

  const allBounds = collectBounds(input.nodeIds, input.layout, nodeWidth)
  if (!allBounds) return fallback

  const rawAll = scaleToFit(allBounds, input.canvasWidth, input.canvasHeight)
  if (rawAll >= SESSION_GRAPH_SAMPLE_MIN_SCALE) {
    return viewportForBounds(
      allBounds,
      input.canvasWidth,
      input.canvasHeight,
      Math.min(SESSION_GRAPH_SAMPLE_MAX_SCALE, rawAll),
    )
  }

  const focusIds = largestSessionGraphComponentIds(input.nodeIds, input.edges)
  const focusBounds = collectBounds(focusIds, input.layout, nodeWidth) ?? allBounds
  const rawFocus = scaleToFit(focusBounds, input.canvasWidth, input.canvasHeight)
  const scale = Math.min(
    SESSION_GRAPH_SAMPLE_MAX_SCALE,
    Math.max(SESSION_GRAPH_SAMPLE_MIN_SCALE, rawFocus),
  )
  return viewportForBounds(focusBounds, input.canvasWidth, input.canvasHeight, scale)
}
