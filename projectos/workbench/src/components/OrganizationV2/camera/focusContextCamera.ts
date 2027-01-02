import type {
  BlueprintId,
  CloneId,
  OrganizationSnapshot,
  PodId,
  SpotlightTarget,
} from '../state/types'
import { prefersReducedMotion } from './semanticNodeBudget'

export type SpotlightInput = {
  podId?: PodId
  blueprintId?: BlueprintId
  cloneId?: CloneId
}

/** Build Focus+Context spotlight with direct upstream/downstream neighbors. */
export function buildSpotlightTarget(
  snapshot: OrganizationSnapshot,
  input: SpotlightInput,
): SpotlightTarget {
  const clone = input.cloneId
    ? snapshot.clones.find((c) => c.id === input.cloneId)
    : undefined
  const blueprintId = input.blueprintId ?? clone?.blueprintId
  const blueprint = blueprintId
    ? snapshot.blueprints.find((b) => b.id === blueprintId)
    : undefined
  const podId = input.podId ?? clone?.podId ?? blueprint?.podId

  const neighborBlueprintIds: BlueprintId[] = []
  const neighborCloneIds: CloneId[] = []

  if (podId) {
    for (const bp of snapshot.blueprints) {
      if (bp.podId === podId && bp.id !== blueprintId) {
        neighborBlueprintIds.push(bp.id)
      }
    }
  }

  if (blueprintId) {
    for (const c of snapshot.clones) {
      if (c.blueprintId === blueprintId && c.id !== input.cloneId) {
        neighborCloneIds.push(c.id)
      }
    }
  }

  if (clone?.parentCloneId) {
    neighborCloneIds.push(clone.parentCloneId)
  }
  for (const sibling of snapshot.clones) {
    if (sibling.parentCloneId && sibling.parentCloneId === input.cloneId) {
      neighborCloneIds.push(sibling.id)
    }
  }

  return {
    podId,
    blueprintId,
    cloneId: input.cloneId,
    neighborBlueprintIds: [...new Set(neighborBlueprintIds)],
    neighborCloneIds: [...new Set(neighborCloneIds)],
  }
}

export function isSpotlightDimmed(
  spotlight: SpotlightTarget | null,
  kind: 'pod' | 'blueprint' | 'clone',
  id: string,
): boolean {
  if (!spotlight) return false
  if (kind === 'pod') {
    return Boolean(spotlight.podId && spotlight.podId !== id)
  }
  if (kind === 'blueprint') {
    if (spotlight.blueprintId === id) return false
    if (spotlight.neighborBlueprintIds.includes(id as BlueprintId)) return false
    return true
  }
  if (spotlight.cloneId === id) return false
  if (spotlight.neighborCloneIds.includes(id as CloneId)) return false
  return true
}

export function isSpotlightFocused(
  spotlight: SpotlightTarget | null,
  kind: 'blueprint' | 'clone',
  id: string,
): boolean {
  if (!spotlight) return false
  if (kind === 'blueprint') return spotlight.blueprintId === id
  return spotlight.cloneId === id
}

export function shouldAnimateSpotlight(reduceMotion = prefersReducedMotion()): boolean {
  return !reduceMotion
}
