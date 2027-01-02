import {
  ORG_V2_SEMANTIC_NODE_CAP,
  type OrgBlueprint,
  type OrgClone,
  type OrgPod,
  type ZoomLevel,
} from '../state/types'

export type VisibleSemanticNode =
  | { kind: 'pod'; id: string }
  | { kind: 'blueprint'; id: string }
  | { kind: 'clone'; id: string }
  | { kind: 'aggregate'; id: string; count: number; label: string }

export type SemanticBudgetResult = {
  nodes: VisibleSemanticNode[]
  totalBeforeCap: number
  capped: boolean
  aggregateCount: number
}

/**
 * Enforce ≤ 40 semantic nodes in the viewport.
 * L1 counts pods only. L2 counts expanded pod blueprints + clone pills
 * (+ sibling pods as dimmed context, counted).
 */
export function budgetSemanticNodes(input: {
  zoom: ZoomLevel
  pods: OrgPod[]
  blueprints: OrgBlueprint[]
  clones: OrgClone[]
  expandedPodId: string | null
  cap?: number
}): SemanticBudgetResult {
  const cap = input.cap ?? ORG_V2_SEMANTIC_NODE_CAP
  const nodes: VisibleSemanticNode[] = []

  if (input.zoom === 'L1' || !input.expandedPodId) {
    for (const pod of input.pods) {
      nodes.push({ kind: 'pod', id: pod.id })
    }
    return {
      nodes,
      totalBeforeCap: nodes.length,
      capped: false,
      aggregateCount: 0,
    }
  }

  const expanded = input.expandedPodId
  for (const pod of input.pods) {
    nodes.push({ kind: 'pod', id: pod.id })
  }

  const memberBlueprints = input.blueprints.filter((b) => b.podId === expanded)
  const memberClones = input.clones.filter((c) => c.podId === expanded)

  for (const bp of memberBlueprints) {
    nodes.push({ kind: 'blueprint', id: bp.id })
  }
  for (const clone of memberClones) {
    nodes.push({ kind: 'clone', id: clone.id })
  }

  const totalBeforeCap = nodes.length
  if (nodes.length <= cap) {
    return { nodes, totalBeforeCap, capped: false, aggregateCount: 0 }
  }

  // Prefer keeping pods + blueprints; aggregate overflow clones first, then blueprints.
  const kept: VisibleSemanticNode[] = []
  const overflow: VisibleSemanticNode[] = []
  for (const node of nodes) {
    if (kept.length < cap - 1) {
      kept.push(node)
    } else {
      overflow.push(node)
    }
  }
  const aggregateCount = overflow.length
  if (aggregateCount > 0) {
    kept.push({
      kind: 'aggregate',
      id: `agg_${expanded}`,
      count: aggregateCount,
      label: `+${aggregateCount} more`,
    })
  }
  return {
    nodes: kept,
    totalBeforeCap,
    capped: true,
    aggregateCount,
  }
}

export function prefersReducedMotion(): boolean {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') {
    return false
  }
  return window.matchMedia('(prefers-reduced-motion: reduce)').matches
}
