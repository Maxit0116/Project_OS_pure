import type { PoolDecision } from './projectAgentPoolDecisions'
import { formatElapsed } from './poolTiming'

export type Translate = (path: string, params?: Record<string, string | number>) => string

/**
 * Title for a decision row. Content-derived titles (objective, summary, path) come from the
 * run itself; decisions without one fall back to a localized label for their kind.
 */
export function decisionTitle(decision: PoolDecision, ts: Translate): string {
  if (decision.title) return decision.title
  if (decision.kind === 'decomposition') {
    return ts('agentFlow.pool.decision.decompositionTitle', {
      count: Number(decision.titleParams?.count ?? decision.childIds.length),
    })
  }
  return ts(`agentFlow.pool.decision.kind.${decision.kind}`)
}

/** Weak reference timing: offset from the pool origin. */
export function decisionOffsetLabel(startMs: number): string {
  return `+${formatElapsed(startMs)}`
}

export function decisionDurationLabel(decision: Pick<PoolDecision, 'startMs' | 'endMs'>): string | null {
  if (decision.endMs == null || decision.endMs <= decision.startMs) return null
  return formatElapsed(decision.endMs - decision.startMs)
}

export function filesLabel(count: number, ts: Translate): string {
  return count === 1
    ? ts('agentFlow.pool.decision.fileCount')
    : ts('agentFlow.pool.decision.filesCount', { count })
}
