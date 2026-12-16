import { describe, expect, it } from 'vitest'
import { assembleGithubDomainModel } from '../assembleGithubDomainModel'
import { buildGithubGraphModel } from '../buildGithubGraphModel'
import { buildFeatureTreeProjection } from '../buildFeatureTreeProjection'
import { buildGithubSwimlaneModel } from '../buildGithubSwimlaneModel'
import {
  SAMPLE_SHA,
  buildGithubGraphSampleSnapshot,
} from './githubGraphSampleData'
import { useGithubGraphSampleStore } from './githubGraphSampleStore'

describe('githubGraphSampleData', () => {
  it('builds a partition model with slash groups, PRs, and worktrees', () => {
    const snapshot = buildGithubGraphSampleSnapshot('partition')
    const model = buildGithubGraphModel(snapshot.modelInput)
    expect(model.repoLabel).toBe('acme/pulse')
    expect(model.nodes.some((node) => node.kind === 'group')).toBe(true)
    expect(model.nodes.some((node) => node.kind === 'pr')).toBe(true)
    expect(model.nodes.some((node) => node.kind === 'worktree')).toBe(true)
    expect(snapshot.modelInput.features.length).toBeGreaterThan(0)
  })

  it('projects feature hierarchy with typed associations', () => {
    const snapshot = buildGithubGraphSampleSnapshot('features')
    const domain = assembleGithubDomainModel({
      repoLabel: snapshot.modelInput.repoLabel,
      defaultBranch: snapshot.modelInput.defaultBranch,
      remoteUrl: snapshot.modelInput.remoteUrl,
      branches: snapshot.modelInput.branches,
      commits: snapshot.modelInput.commits,
      pullRequests: snapshot.modelInput.pullRequests,
      features: snapshot.modelInput.features,
      associations: snapshot.modelInput.relations,
    })
    const enriched = {
      ...domain,
      branches: domain.branches.map((branch) => ({
        ...branch,
        ...(snapshot.branchHeadShas[branch.name]
          ? { headSha: snapshot.branchHeadShas[branch.name] }
          : {}),
      })),
    }
    const projection = buildFeatureTreeProjection(enriched, {
      expandedFeatureIds: snapshot.navSeed.expandedFeatureIds,
    })
    expect(projection.nodes.some((node) => node.kind === 'feature')).toBe(true)
    expect(
      projection.nodes.some((node) => node.name === 'Login form'),
    ).toBe(true)
  })

  it('keeps real merge parents for history swimlane', () => {
    const snapshot = buildGithubGraphSampleSnapshot('history')
    const domain = assembleGithubDomainModel({
      repoLabel: snapshot.modelInput.repoLabel,
      defaultBranch: snapshot.modelInput.defaultBranch,
      branches: snapshot.modelInput.branches,
      commits: snapshot.modelInput.commits,
      pullRequests: snapshot.modelInput.pullRequests,
      features: snapshot.modelInput.features,
      associations: snapshot.modelInput.relations,
    })
    const enriched = {
      ...domain,
      branches: domain.branches.map((branch) => ({
        ...branch,
        ...(snapshot.branchHeadShas[branch.name]
          ? { headSha: snapshot.branchHeadShas[branch.name] }
          : {}),
      })),
      pullRequests: domain.pullRequests.map((pr) => ({
        ...pr,
        ...(snapshot.prHeadShas[pr.number]
          ? { headSha: snapshot.prHeadShas[pr.number] }
          : {}),
      })),
    }
    const scope = snapshot.navSeed.historyScope
    expect(scope).toBeTruthy()
    const swimlane = buildGithubSwimlaneModel({
      scope: scope!,
      domainModel: enriched,
      commits: snapshot.modelInput.commits,
      truncated: false,
      dirty: false,
    })
    expect(swimlane.rows.some((row) => row.sha === SAMPLE_SHA.merge)).toBe(true)
    expect(
      snapshot.modelInput.commits.find((c) => c.sha === SAMPLE_SHA.merge)
        ?.parentShas,
    ).toEqual([SAMPLE_SHA.main2, SAMPLE_SHA.auth2])
  })

  it('marks dirty scenario for recovery banner UX', () => {
    const snapshot = buildGithubGraphSampleSnapshot('dirty')
    expect(snapshot.modelInput.dirty).toBe(true)
    expect(snapshot.navSeed.activeMode).toBe('partition')
  })
})

describe('githubGraphSampleStore', () => {
  it('toggles enable and rebuilds scenario snapshots', () => {
    useGithubGraphSampleStore.getState().disable()
    useGithubGraphSampleStore.getState().enable('features')
    expect(useGithubGraphSampleStore.getState().enabled).toBe(true)
    expect(useGithubGraphSampleStore.getState().scenario).toBe('features')
    expect(
      useGithubGraphSampleStore.getState().snapshot.navSeed.activeMode,
    ).toBe('feature-tree')

    const epoch = useGithubGraphSampleStore.getState().seedEpoch
    useGithubGraphSampleStore.getState().setScenario('history')
    expect(useGithubGraphSampleStore.getState().seedEpoch).toBeGreaterThan(epoch)
    expect(
      useGithubGraphSampleStore.getState().snapshot.navSeed.activeMode,
    ).toBe('git-history')

    useGithubGraphSampleStore.getState().disable()
    expect(useGithubGraphSampleStore.getState().enabled).toBe(false)
  })
})
