import { describe, expect, it } from 'vitest'
import { budgetSemanticNodes } from './semanticNodeBudget'
import { DEFAULT_ORG_V2_FIXTURE } from '../state/fixtures'
import { ORG_V2_SEMANTIC_NODE_CAP } from '../state/types'
import type { OrgBlueprint, OrgClone, OrgPod } from '../state/types'

describe('budgetSemanticNodes', () => {
  it('counts only pods at L1 and stays under the hard cap', () => {
    const result = budgetSemanticNodes({
      zoom: 'L1',
      pods: DEFAULT_ORG_V2_FIXTURE.pods,
      blueprints: DEFAULT_ORG_V2_FIXTURE.blueprints,
      clones: DEFAULT_ORG_V2_FIXTURE.clones,
      expandedPodId: null,
    })
    expect(result.nodes.every((n) => n.kind === 'pod')).toBe(true)
    expect(result.nodes.length).toBe(DEFAULT_ORG_V2_FIXTURE.pods.length)
    expect(result.nodes.length).toBeLessThanOrEqual(ORG_V2_SEMANTIC_NODE_CAP)
    expect(result.capped).toBe(false)
  })

  it('aggregates overflow when L2 would exceed the ≤40 semantic node budget', () => {
    const pods: OrgPod[] = Array.from({ length: 8 }, (_, i) => ({
      id: `pod_x${i}` as OrgPod['id'],
      name: { en: `Pod ${i}`, zh: `舱 ${i}` },
      leadBotId: `nbp_x${i}` as OrgBlueprint['id'],
      memberBlueprintIds: [],
      activeCloneIds: [],
      budget: { softTokenLimit: 10, hardTokenLimit: 20, usedTokens: 1 },
      advisoryCount: 0,
    }))
    const blueprints: OrgBlueprint[] = Array.from({ length: 20 }, (_, i) => ({
      id: `nbp_x${i}` as OrgBlueprint['id'],
      podId: 'pod_x0' as OrgPod['id'],
      displayName: { en: `Bot ${i}`, zh: `Bot ${i}` },
      roleLabel: { en: 'Role', zh: '角色' },
      domainKind: 'software_engineering',
      trustTier: 'emerging',
      verifiedCredentialLabel: 'Pass@1',
      verifiedRuns: 1,
      charterRuleCount: 1,
      recentExperienceDelta: 1,
      pendingAdvisorAlerts: 0,
      skillIds: [],
      privacyOptIn: false,
      passRate: 0.5,
      experienceCount: 1,
    }))
    const clones: OrgClone[] = Array.from({ length: 25 }, (_, i) => ({
      id: `clone_x${i}` as OrgClone['id'],
      podId: 'pod_x0' as OrgPod['id'],
      blueprintId: `nbp_x${i % 20}` as OrgBlueprint['id'],
      title: `clone-${i}`,
      status: 'running',
      budget: { softTokenLimit: 10, hardTokenLimit: 20, usedTokens: 1 },
    }))

    const result = budgetSemanticNodes({
      zoom: 'L2',
      pods,
      blueprints,
      clones,
      expandedPodId: 'pod_x0',
      cap: 40,
    })

    expect(result.totalBeforeCap).toBeGreaterThan(40)
    expect(result.nodes.length).toBeLessThanOrEqual(40)
    expect(result.capped).toBe(true)
    expect(result.aggregateCount).toBeGreaterThan(0)
    expect(result.nodes.some((n) => n.kind === 'aggregate')).toBe(true)
  })
})
