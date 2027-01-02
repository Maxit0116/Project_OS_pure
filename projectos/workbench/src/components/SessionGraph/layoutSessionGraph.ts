import type { SessionGraphModel } from '@contracts/index'
import { layoutSessionForkForest } from './sessionForkTreeLayout'
import type {
  SessionGraphLayout,
  SessionGraphLayoutExtraNode,
} from './sessionGraphNodeMetrics'

export {
  SESSION_NODE_FOOT_HEIGHT,
  SESSION_NODE_HEAD_HEIGHT,
  SESSION_NODE_HEIGHT,
  SESSION_NODE_MIN_STRIP_ROWS,
  SESSION_NODE_STRIP_PAD,
  SESSION_NODE_STRIP_PAD_TOP,
  SESSION_NODE_STRIP_ROW,
  SESSION_NODE_WIDTH,
  SESSION_WORKSPACE_NODE_HEIGHT,
  SESSION_WORKSPACE_NODE_WIDTH,
  SESSION_WORKSPACE_STUB_HEIGHT,
  SESSION_WORKSPACE_STUB_WIDTH,
  estimateSessionGraphNodeHeight,
  estimateSessionNodeHeight,
} from './sessionGraphNodeMetrics'
export type {
  SessionGraphLayout,
  SessionGraphLayoutExtraNode,
} from './sessionGraphNodeMetrics'

export interface SessionGraphLayoutOptions {
  /** Live card heights, used so default packing matches rendered boxes. */
  heights?: Record<string, number>
}

export async function layoutSessionGraph(
  model: SessionGraphModel,
  extras: SessionGraphLayoutExtraNode[] = [],
  options: SessionGraphLayoutOptions = {},
): Promise<SessionGraphLayout> {
  return layoutSessionForkForest(model, extras, options.heights ?? {})
}
