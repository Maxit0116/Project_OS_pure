import { SESSION_GRAPH_STRIP_MAX_ITEMS } from '@contracts/index'

export const SESSION_NODE_WIDTH = 252
/** Compact head row: task + title + live chip. */
export const SESSION_NODE_HEAD_HEIGHT = 34
/** Footer: message count + relative time. */
export const SESSION_NODE_FOOT_HEIGHT = 26
/** Vertical padding around the strip list. */
export const SESSION_NODE_STRIP_PAD = 8
/** Strip list top padding inside the card. */
export const SESSION_NODE_STRIP_PAD_TOP = 2
/** One curated strip row. */
export const SESSION_NODE_STRIP_ROW = 22
/** Empty / missing strip still reserves one row for the empty label. */
export const SESSION_NODE_MIN_STRIP_ROWS = 1

/**
 * Card height grows with strip rows up to SESSION_GRAPH_STRIP_MAX_ITEMS.
 * Beyond that the strip scrolls inside a fixed viewport of that many rows.
 */
export function estimateSessionNodeHeight(stripCount: number): number {
  const rows = Math.min(
    Math.max(SESSION_NODE_MIN_STRIP_ROWS, stripCount),
    SESSION_GRAPH_STRIP_MAX_ITEMS,
  )
  return (
    SESSION_NODE_HEAD_HEIGHT +
    SESSION_NODE_STRIP_PAD +
    rows * SESSION_NODE_STRIP_ROW +
    SESSION_NODE_FOOT_HEIGHT
  )
}

/** Compact card when there is no strip content yet. */
export const SESSION_NODE_HEIGHT = estimateSessionNodeHeight(0)

export function estimateSessionGraphNodeHeight(node: {
  stripCount: number
}): number {
  return estimateSessionNodeHeight(node.stripCount)
}

export interface SessionGraphLayout {
  width: number
  height: number
  positions: Record<string, { x: number; y: number }>
  heights: Record<string, number>
}

export const SESSION_WORKSPACE_NODE_WIDTH = 268
export const SESSION_WORKSPACE_NODE_HEIGHT = 148
export const SESSION_WORKSPACE_STUB_WIDTH = 176
export const SESSION_WORKSPACE_STUB_HEIGHT = 56

export interface SessionGraphLayoutExtraNode {
  id: string
  width: number
  height: number
}
