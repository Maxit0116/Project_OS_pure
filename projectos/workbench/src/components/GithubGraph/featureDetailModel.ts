import type {
  GithubDomainModel,
  GithubFeature,
  GithubFeatureStatus,
  GithubPullRequestRef,
} from '@contracts/github-domain'

/**
 * Pure logic for the Feature detail panel: association lookup, explicit edits
 * (rename / status / re-parent), and cycle-safe re-parent candidates.
 * Kept framework-free so it is unit-testable without a React harness.
 */

export type FeatureAssociationKind = 'branch' | 'pr' | 'issue'

export interface FeatureAssociation {
  /** Stable relation id — used to remove the association. */
  relationId: string
  kind: FeatureAssociationKind
  /** Human-readable label (branch name, `#num title`, `#num`). */
  label: string
  /** Relation target key (branch name or number as string). */
  targetKey: string
  /** Relation was explicitly flagged stale. */
  stale: boolean
  /** Target no longer exists in the current domain snapshot. */
  missing: boolean
}

export interface FeatureAssociations {
  branches: FeatureAssociation[]
  prs: FeatureAssociation[]
  issues: FeatureAssociation[]
}

/**
 * Collect a feature's typed associations to branches, PRs, and issues.
 * Only outgoing feature relations are considered; git facts are untouched.
 */
export function collectFeatureAssociations(
  model: GithubDomainModel,
  featureId: string,
): FeatureAssociations {
  const branches: FeatureAssociation[] = []
  const prs: FeatureAssociation[] = []
  const issues: FeatureAssociation[] = []

  const branchNames = new Set(model.branches.map((branch) => branch.name))
  const prByNumber = new Map<string, GithubPullRequestRef>()
  for (const pr of model.pullRequests) prByNumber.set(String(pr.number), pr)
  const issueNumbers = new Set(
    model.features
      .map((feature) => feature.issueRef?.number)
      .filter((value): value is number => typeof value === 'number')
      .map((value) => String(value)),
  )

  for (const rel of model.relations) {
    if (rel.fromType !== 'feature' || rel.fromKey !== featureId) continue
    if (rel.kind === 'feature-implemented-by' && rel.toType === 'branch') {
      branches.push({
        relationId: rel.id,
        kind: 'branch',
        label: rel.toKey,
        targetKey: rel.toKey,
        stale: rel.stale,
        missing: !branchNames.has(rel.toKey),
      })
    } else if (rel.kind === 'feature-reviewed-by' && rel.toType === 'pr') {
      const pr = prByNumber.get(rel.toKey)
      prs.push({
        relationId: rel.id,
        kind: 'pr',
        label: pr ? `#${pr.number} ${pr.title}` : `#${rel.toKey}`,
        targetKey: rel.toKey,
        stale: rel.stale,
        missing: !pr,
      })
    } else if (rel.kind === 'feature-tracked-by' && rel.toType === 'issue') {
      issues.push({
        relationId: rel.id,
        kind: 'issue',
        label: `#${rel.toKey}`,
        targetKey: rel.toKey,
        stale: rel.stale,
        missing: !issueNumbers.has(rel.toKey),
      })
    }
  }

  return { branches, prs, issues }
}

export interface FeatureEditPatch {
  title?: string
  description?: string
  status?: GithubFeatureStatus
  /** `null` detaches the feature to a repo root. */
  parentFeatureId?: string | null
}

/**
 * Apply an explicit edit to a feature, trimming text and stamping `updatedAt`.
 * Returns `null` when the edit would leave an empty title (invalid).
 */
export function applyFeatureEdit(
  feature: GithubFeature,
  patch: FeatureEditPatch,
  now: string = new Date().toISOString(),
): GithubFeature | null {
  const next: GithubFeature = { ...feature, updatedAt: now }

  if (patch.title !== undefined) {
    const trimmed = patch.title.trim()
    if (!trimmed) return null
    next.title = trimmed
  }

  if (patch.description !== undefined) {
    const trimmed = patch.description.trim()
    if (trimmed) next.description = trimmed
    else delete next.description
  }

  if (patch.status !== undefined) {
    next.status = patch.status
  }

  if (patch.parentFeatureId !== undefined) {
    if (patch.parentFeatureId === null) delete next.parentFeatureId
    else next.parentFeatureId = patch.parentFeatureId
  }

  return next
}

/**
 * Would making `newParentId` the parent of `featureId` create a cycle?
 * Walks the ancestor chain of the proposed parent. Guards pre-existing cycles.
 */
export function wouldCreateFeatureCycle(
  features: readonly GithubFeature[],
  featureId: string,
  newParentId: string | null,
): boolean {
  if (newParentId === null) return false
  if (newParentId === featureId) return true
  const byId = new Map(features.map((feature) => [feature.id, feature]))
  const seen = new Set<string>()
  let cursor: string | null | undefined = newParentId
  while (cursor) {
    if (cursor === featureId) return true
    if (seen.has(cursor)) break
    seen.add(cursor)
    cursor = byId.get(cursor)?.parentFeatureId ?? null
  }
  return false
}

/**
 * Features eligible to become the parent of `featureId`: excludes the feature
 * itself and any descendant (which would form a cycle).
 */
export function listReparentCandidates(
  features: readonly GithubFeature[],
  featureId: string,
): GithubFeature[] {
  return features.filter(
    (candidate) =>
      candidate.id !== featureId &&
      !wouldCreateFeatureCycle(features, featureId, candidate.id),
  )
}
