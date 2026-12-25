import { describe, expect, it } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'
import {
  ChatSessionRecordSchema,
  buildSessionGraph,
  resolveChatSessionClassification,
} from '@contracts/index'
import {
  SAMPLE_GRAPH,
  SAMPLE_SESSION,
  buildSessionGraphSampleSnapshot,
} from './sessionGraphSampleData'
import SessionGraphSampleLauncher from './SessionGraphSampleLauncher'
import SessionGraphSampleToolbar from './SessionGraphSampleToolbar'
import { classifySessionTask } from '../sessionTaskKind'

describe('sessionGraphSampleData', () => {
  it('builds a branched overview forest with valid session records', () => {
    const snapshot = buildSessionGraphSampleSnapshot('overview', 'zh', 'proj_sample')
    expect(snapshot.records.length).toBeGreaterThan(20)
    for (const record of snapshot.records) {
      expect(ChatSessionRecordSchema.parse(record).head.id).toBe(record.head.id)
    }

    const topics = snapshot.records.filter(
      (record) => resolveChatSessionClassification(record.head) === 'topic',
    )
    const forks = topics.filter((record) => record.head.parentSessionId)
    expect(forks.length).toBeGreaterThanOrEqual(18)
    expect(forks.some((record) => record.head.forkLayout === 'aside')).toBe(true)
    expect(forks.some((record) => record.head.forkLayout === 'below')).toBe(true)

    const model = buildSessionGraph(
      snapshot.records.map((record) => record.head),
      { graphId: SAMPLE_GRAPH.checkout },
    )
    expect(model.nodes.length).toBeGreaterThan(10)
    expect(model.edges.length).toBeGreaterThanOrEqual(10)
    expect(model.misc.length).toBeGreaterThanOrEqual(6)
    expect(snapshot.workspaceDocs).toHaveLength(0)
  })

  it('covers task kinds, live states, tidy, and sweep on overview', () => {
    const snapshot = buildSessionGraphSampleSnapshot('overview', 'en', 'proj_sample')
    const byId = Object.fromEntries(snapshot.records.map((record) => [record.head.id, record]))
    expect(byId[SAMPLE_SESSION.checkout]?.head.status).toBe('running')
    expect(byId[SAMPLE_SESSION.plan]?.snapshot?.pendingPlan?.id).toBe('plan_sample_checkout_redesign')
    expect(byId[SAMPLE_SESSION.payFix]?.head.status).toBe('error')
    expect(
      classifySessionTask(
        byId[SAMPLE_SESSION.layout]?.head.title,
        byId[SAMPLE_SESSION.layout]?.head.responsibility,
      ),
    ).toBe('design')
    expect(classifySessionTask(byId[SAMPLE_SESSION.payFix]?.head.title)).toBe('fix')
    expect(classifySessionTask(byId[SAMPLE_SESSION.plan]?.head.title)).toBe('plan')
    expect(classifySessionTask(byId[SAMPLE_SESSION.pr]?.head.title)).toBe('git')
    expect(classifySessionTask(byId[SAMPLE_SESSION.setup]?.head.title)).toBe('setup')
    expect(classifySessionTask(byId[SAMPLE_SESSION.quiet]?.head.title)).toBe('explore')
    expect(snapshot.tidyPlan?.clusters.length).toBeGreaterThan(0)
    expect(snapshot.sweepPlan?.candidates.length).toBeGreaterThan(0)
  })

  it('hides branch cards behind workspaces only in the workspace scenario', () => {
    const workspace = buildSessionGraphSampleSnapshot('workspace', 'zh', 'proj_sample')
    expect(workspace.workspaceDocs[0]?.workspaces.length).toBeGreaterThanOrEqual(3)
    expect(workspace.focusWorkspaceId).toBeTruthy()
    const empty = buildSessionGraphSampleSnapshot('empty', 'zh', 'proj_sample')
    expect(empty.records).toHaveLength(0)
  })
})

describe('SessionGraphSampleLauncher', () => {
  it('exposes a labelled chrome entry', () => {
    const html = renderToStaticMarkup(<SessionGraphSampleLauncher compact />)
    expect(html).toContain('data-session-graph-sample-launcher')
  })
})

describe('SessionGraphSampleToolbar', () => {
  it('stays out of the Sessions header until the sample is on', () => {
    const html = renderToStaticMarkup(<SessionGraphSampleToolbar />)
    expect(html).toBe('')
  })
})
