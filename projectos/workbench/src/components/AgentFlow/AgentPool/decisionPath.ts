import type {
  AgentDecisionTree,
  DecisionKind,
  DecisionScale,
  PoolDecision,
} from './projectAgentPoolDecisions'

export type CurrentDecisionKind = 'decision' | 'waiting'

export interface CurrentDecisionFocus {
  id: string
  scale: DecisionScale
  kind: CurrentDecisionKind
  decision: PoolDecision | null
  decisionKind: DecisionKind | null
  total: number
}

function scaleRank(scale: DecisionScale): number {
  if (scale === 'implementation') return 3
  if (scale === 'design') return 2
  return 1
}

function isLiveDecision(decision: PoolDecision): boolean {
  return decision.status !== 'superseded'
}

function pickLatestLeaf(
  active: PoolDecision[],
  byId: Map<string, PoolDecision>,
): PoolDecision {
  const leaves = active.filter((decision) =>
    decision.childIds.every((id) => {
      const child = byId.get(id)
      return !child || child.status === 'superseded'
    }),
  )
  return leaves[leaves.length - 1] ?? active[active.length - 1]!
}

function nextScale(scale: DecisionScale): DecisionScale | null {
  if (scale === 'direction') return 'design'
  if (scale === 'design') return 'implementation'
  return null
}

/**
 * Collapsed Pool ticker: one current decision.
 * Prefers the deepest pending decision, otherwise the latest live leaf.
 * A live run that has finished a level but not started the next shows waiting.
 */
export function currentDecisionFocus(
  tree: AgentDecisionTree,
  options: { live?: boolean } = {},
): CurrentDecisionFocus | null {
  const live = options.live ?? false
  const byId = new Map(tree.decisions.map((decision) => [decision.id, decision]))
  const active = tree.decisions.filter(isLiveDecision)
  if (active.length === 0) return null

  const pending = active
    .filter((decision) => decision.status === 'pending')
    .sort((a, b) => scaleRank(b.scale) - scaleRank(a.scale) || b.startMs - a.startMs)
  const focus = pending[0] ?? pickLatestLeaf(active, byId)
  const total = active.length

  if (live && pending.length === 0) {
    const upcoming = nextScale(focus.scale)
    const hasUpcoming = upcoming
      ? active.some((decision) => decision.scale === upcoming)
      : false
    if (upcoming && !hasUpcoming) {
      return {
        id: `waiting:${upcoming}`,
        scale: upcoming,
        kind: 'waiting',
        decision: null,
        decisionKind: null,
        total,
      }
    }
  }

  return {
    id: focus.id,
    scale: focus.scale,
    kind: 'decision',
    decision: focus,
    decisionKind: focus.kind,
    total,
  }
}
