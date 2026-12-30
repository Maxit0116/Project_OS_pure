import { describe, expect, it } from 'vitest'
import type { GithubDomainModel, GithubFeature } from '@contracts/github-domain'
import {
  applyFeatureEdit,
  collectFeatureAssociations,
  listReparentCandidates,
  wouldCreateFeatureCycle,
} from './featureDetailModel'

const model: GithubDomainModel = {
  repo: { posId: 'repo:acme/demo', fullName: 'acme/demo', defaultBranch: 'main' },
  features: [
    { id: 'feat:auth', title: 'Auth', status: 'active' },
    { id: 'feat:login', title: 'Login', status: 'planned', parentFeatureId: 'feat:auth' },
    { id: 'feat:sso', title: 'SSO', status: 'planned', parentFeatureId: 'feat:login' },
  ],
  branches: [{ name: 'alice/auth', remote: false, deleted: false }],
  commits: [],
  pullRequests: [
    {
      number: 12,
      title: 'Add auth',
      url: 'https://example.test/pr/12',
      headRef: 'alice/auth',
      baseRef: 'main',
      state: 'open',
    },
  ],
  relations: [
    {
      id: 'rel:impl',
      kind: 'feature-implemented-by',
      fromType: 'feature',
      fromKey: 'feat:auth',
      toType: 'branch',
      toKey: 'alice/auth',
      source: 'user',
      stale: false,
    },
    {
      id: 'rel:impl-gone',
      kind: 'feature-implemented-by',
      fromType: 'feature',
      fromKey: 'feat:auth',
      toType: 'branch',
      toKey: 'alice/removed',
      source: 'user',
      stale: false,
    },
    {
      id: 'rel:review',
      kind: 'feature-reviewed-by',
      fromType: 'feature',
      fromKey: 'feat:auth',
      toType: 'pr',
      toKey: '12',
      source: 'user',
      stale: false,
    },
    {
      id: 'rel:review-gone',
      kind: 'feature-reviewed-by',
      fromType: 'feature',
      fromKey: 'feat:auth',
      toType: 'pr',
      toKey: '99',
      source: 'user',
      stale: false,
    },
  ],
}

describe('collectFeatureAssociations', () => {
  it('collects branch and PR associations with labels', () => {
    const assoc = collectFeatureAssociations(model, 'feat:auth')
    expect(assoc.branches.map((item) => item.relationId)).toEqual([
      'rel:impl',
      'rel:impl-gone',
    ])
    expect(assoc.prs).toHaveLength(2)
    expect(assoc.prs[0]?.label).toBe('#12 Add auth')
  })

  it('flags missing targets as stale-ish via missing flag', () => {
    const assoc = collectFeatureAssociations(model, 'feat:auth')
    const missingBranch = assoc.branches.find((item) => item.targetKey === 'alice/removed')
    const missingPr = assoc.prs.find((item) => item.targetKey === '99')
    expect(missingBranch?.missing).toBe(true)
    expect(assoc.branches.find((item) => item.targetKey === 'alice/auth')?.missing).toBe(false)
    expect(missingPr?.missing).toBe(true)
    expect(missingPr?.label).toBe('#99')
  })

  it('returns empty sets for unknown feature', () => {
    const assoc = collectFeatureAssociations(model, 'feat:nope')
    expect(assoc.branches).toEqual([])
    expect(assoc.prs).toEqual([])
    expect(assoc.issues).toEqual([])
  })
})

describe('applyFeatureEdit', () => {
  const base: GithubFeature = { id: 'feat:auth', title: 'Auth', status: 'active' }

  it('renames and stamps updatedAt', () => {
    const next = applyFeatureEdit(base, { title: '  Authentication  ' }, '2026-11-30T00:00:00.000Z')
    expect(next?.title).toBe('Authentication')
    expect(next?.updatedAt).toBe('2026-11-30T00:00:00.000Z')
  })

  it('rejects empty title', () => {
    expect(applyFeatureEdit(base, { title: '   ' })).toBeNull()
  })

  it('changes status without touching other fields', () => {
    const next = applyFeatureEdit(base, { status: 'done' }, 'now')
    expect(next?.status).toBe('done')
    expect(next?.title).toBe('Auth')
  })

  it('re-parents and detaches to root', () => {
    const attached = applyFeatureEdit(base, { parentFeatureId: 'feat:root' }, 'now')
    expect(attached?.parentFeatureId).toBe('feat:root')
    const detached = applyFeatureEdit(
      { ...base, parentFeatureId: 'feat:root' },
      { parentFeatureId: null },
      'now',
    )
    expect(detached?.parentFeatureId).toBeUndefined()
  })

  it('clears description when blanked', () => {
    const withDesc: GithubFeature = { ...base, description: 'old' }
    const next = applyFeatureEdit(withDesc, { description: '  ' }, 'now')
    expect(next?.description).toBeUndefined()
  })
})

describe('wouldCreateFeatureCycle / listReparentCandidates', () => {
  it('detects self and descendant cycles', () => {
    expect(wouldCreateFeatureCycle(model.features, 'feat:auth', 'feat:auth')).toBe(true)
    // Making auth a child of its own descendant login would cycle.
    expect(wouldCreateFeatureCycle(model.features, 'feat:auth', 'feat:login')).toBe(true)
    expect(wouldCreateFeatureCycle(model.features, 'feat:auth', 'feat:sso')).toBe(true)
    expect(wouldCreateFeatureCycle(model.features, 'feat:auth', null)).toBe(false)
  })

  it('allows unrelated parents', () => {
    expect(wouldCreateFeatureCycle(model.features, 'feat:login', 'feat:auth')).toBe(false)
  })

  it('excludes self and descendants from reparent candidates', () => {
    const candidates = listReparentCandidates(model.features, 'feat:auth').map((f) => f.id)
    expect(candidates).toEqual([])
    const loginCandidates = listReparentCandidates(model.features, 'feat:login').map((f) => f.id)
    expect(loginCandidates).toEqual(['feat:auth'])
  })
})
