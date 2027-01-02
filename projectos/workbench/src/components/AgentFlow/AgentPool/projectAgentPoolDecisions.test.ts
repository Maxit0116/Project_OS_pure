import { describe, expect, it } from 'vitest'
import type { AgentActionEvent, AgentDelegationEvent } from '@contracts/index'
import {
  flattenDecisionRows,
  isPublicSurfacePath,
  projectAgentDecisions,
  type AgentDecisionTree,
} from './projectAgentPoolDecisions'
import { projectAgentPoolSpans } from './projectAgentPool'

const ORIGIN = Date.parse('2026-01-01T00:00:00.000Z')

let seq = 0
function at(second: number): string {
  return new Date(ORIGIN + second * 1000).toISOString()
}

function action(
  second: number,
  type: AgentActionEvent['type'],
  payload: unknown,
  phaseId?: string,
): AgentActionEvent {
  seq += 1
  return {
    eventId: `evt-${seq}`,
    runId: 'run-1',
    timestamp: at(second),
    type,
    payload,
    ...(phaseId ? { phaseId } : {}),
  } as unknown as AgentActionEvent
}

function delegation(
  second: number,
  type: AgentDelegationEvent['type'],
  payload: unknown,
): AgentDelegationEvent {
  seq += 1
  return {
    eventId: `evt-${seq}`,
    runId: 'root-1',
    timestamp: at(second),
    type,
    payload,
  } as unknown as AgentDelegationEvent
}

function editPlan(second: number, path: string, phaseId?: string, objective = `Change ${path}`) {
  return action(
    second,
    'edit_plan_created',
    {
      path,
      objective,
      anchors: ['fn:render'],
      acceptanceCriteria: ['renders'],
      rationale: `Smallest change in ${path}`,
    },
    phaseId,
  )
}

function project(
  actions: AgentActionEvent[],
  delegationEvents: AgentDelegationEvent[] = [],
  live = false,
): AgentDecisionTree {
  const tree = projectAgentDecisions({
    runId: 'run-1',
    actions,
    delegation: delegationEvents,
    originMs: ORIGIN,
    live,
  })
  if (!tree) throw new Error('expected a decision tree')
  return tree
}

describe('projectAgentDecisions', () => {
  it('returns null when the run carries no decision events', () => {
    expect(
      projectAgentDecisions({
        runId: 'run-1',
        actions: [action(1, 'file_read', { path: 'a.ts', byteLength: 1, status: 'ok' })],
        originMs: ORIGIN,
        live: false,
      }),
    ).toBeNull()
  })

  it('turns a plan → summary → diff → apply → verify run into a nested, evidenced tree', () => {
    const tree = project([
      editPlan(1, 'src/a.ts'),
      action(2, 'decision_summary', { summary: 'Add guard clause' }),
      action(3, 'diff_proposed', {
        files: [{ path: 'src/a.ts', operation: 'modify', additions: 12, deletions: 3 }],
      }),
      action(4, 'apply_result', { filesWritten: ['src/a.ts'], outcome: 'applied' }),
      action(5, 'verification_result', { command: 'npm test', status: 'passed' }),
    ])

    const [approach, impl] = tree.decisions
    expect(approach).toMatchObject({
      scale: 'design',
      kind: 'approach',
      origin: 'observed',
      parentId: null,
      why: 'Smallest change in src/a.ts',
      status: 'realized',
    })
    expect(impl).toMatchObject({
      scale: 'implementation',
      parentId: approach!.id,
      title: 'Add guard clause',
      status: 'realized',
    })
    expect(impl!.evidence.map((item) => item.kind)).toEqual(['diff', 'apply', 'verify'])
    expect(approach!.outcome).toMatchObject({
      files: 1,
      additions: 12,
      deletions: 3,
      applied: true,
      verify: 'passed',
    })
    expect(tree.summary).toMatchObject({
      total: 2,
      files: 1,
      verification: 'passed',
      retries: 0,
      failed: 0,
    })
  })

  it('treats time as reference only: offsets are carried but never decide the structure', () => {
    const fast = project([editPlan(1, 'a.ts'), action(2, 'decision_summary', { summary: 'S' })])
    const slow = project([editPlan(100, 'a.ts'), action(900, 'decision_summary', { summary: 'S' })])
    const shape = (tree: AgentDecisionTree) =>
      tree.decisions.map((d) => [d.scale, d.kind, d.parentId == null, d.status])
    expect(shape(slow)).toEqual(shape(fast))
    expect(slow.decisions[0]!.startMs).toBe(100_000)
  })

  it('marks an earlier approach superseded when the same file is re-planned after a failure', () => {
    const tree = project([
      editPlan(1, 'src/a.ts', 'step_generate'),
      action(2, 'decision_summary', { summary: 'First try' }, 'step_generate'),
      action(3, 'diff_proposed', { files: [{ path: 'src/a.ts', operation: 'modify' }] }),
      action(4, 'verification_result', { command: 'npm test', status: 'failed' }),
      editPlan(10, 'src/a.ts', 'step_generate_r1'),
      action(11, 'decision_summary', { summary: 'Second try' }, 'step_generate_r1'),
      action(12, 'apply_result', { filesWritten: ['src/a.ts'], outcome: 'applied' }),
      action(13, 'verification_result', { command: 'npm test', status: 'passed' }),
    ])

    const first = tree.decisions.find((d) => d.kind === 'approach')!
    const second = tree.decisions.find((d) => d.kind === 'recovery')!
    expect(first.status).toBe('superseded')
    expect(second).toMatchObject({ supersedesId: first.id, attempt: 2, status: 'realized' })
    expect(second.importance.reasons).toContain('retry')
    expect(second.importance.key).toBe(true)
    // A superseded decision is never highlighted, even though its own run failed.
    expect(first.importance.key).toBe(false)
    expect(tree.summary.retries).toBe(1)
    expect(tree.summary.verification).toBe('passed')
  })

  it('rolls a failed verification up to its parents and flags the subtree', () => {
    const tree = project([
      editPlan(1, 'src/a.ts'),
      action(2, 'decision_summary', { summary: 'Change it' }),
      action(3, 'apply_result', { filesWritten: ['src/a.ts'], outcome: 'applied' }),
      action(4, 'verification_result', { command: 'npm test', status: 'failed', exitCode: 1 }),
    ])
    const [approach, impl] = tree.decisions
    expect(impl!.status).toBe('failed')
    expect(approach!.status).toBe('failed')
    expect(approach!.subtreeHasFailed).toBe(true)
    expect(tree.summary.verification).toBe('failed')
  })

  it('does not call an unverified change "realized"', () => {
    const tree = project([
      editPlan(1, 'src/a.ts'),
      action(2, 'decision_summary', { summary: 'Change it' }),
      action(3, 'apply_result', { filesWritten: ['src/a.ts'], outcome: 'applied' }),
      action(4, 'verification_result', { status: 'not_run', reason: 'not_configured' }),
    ])
    expect(tree.decisions[1]!.status).toBe('unverified')
    expect(tree.decisions[0]!.status).toBe('unverified')
  })

  it('keeps pending decisions pending only while the run is live', () => {
    const events = [editPlan(1, 'src/a.ts'), action(2, 'decision_summary', { summary: 'S' })]
    expect(project(events, [], true).decisions[1]!.status).toBe('pending')
    expect(project(events, [], false).decisions[1]!.status).toBe('unverified')
  })

  it('records reviewer verdicts as reviewed decisions and flags rejections', () => {
    const tree = project([
      editPlan(1, 'src/a.ts'),
      action(2, 'proposal_validation_result', {
        path: 'src/a.ts',
        verdict: 'invalid',
        criteria: [
          { criterion: 'renders', status: 'unsatisfied' },
          { criterion: 'typed', status: 'satisfied' },
        ],
        scopeStatus: 'compliant',
        summary: 'Does not render',
        rationale: 'The component returns null',
      }),
    ])
    const review = tree.decisions.find((d) => d.kind === 'review')!
    expect(review).toMatchObject({
      origin: 'reviewed',
      status: 'failed',
      why: 'The component returns null',
      parentId: tree.decisions[0]!.id,
    })
    expect(review.importance.reasons).toEqual(expect.arrayContaining(['reviewRejected', 'failed']))
    expect(review.importance.key).toBe(true)
    expect(review.evidence.map((e) => e.status)).toEqual(['error', 'ok'])
  })

  it('shows policy asks/denials as decisions and ignores plain allows', () => {
    const tree = project([
      editPlan(1, 'src/a.ts'),
      action(2, 'tool_policy_decision', { tool: 'shell', decision: 'allow', reason: 'ok' }),
      action(3, 'tool_policy_decision', { tool: 'rm', decision: 'deny', reason: 'destructive' }),
    ])
    const policies = tree.decisions.filter((d) => d.kind === 'policy')
    expect(policies).toHaveLength(1)
    expect(policies[0]).toMatchObject({ title: 'rm', why: 'destructive', status: 'failed' })
  })

  it('builds direction → per-task design nodes from a delegation plan', () => {
    const tree = project(
      [],
      [
        delegation(1, 'plan_created', {
          plan: {
            planId: 'plan-1',
            objective: 'Split the auth change',
            rationale: 'Three files change independently',
            tasks: [
              { taskId: 't1', filePath: 'src/a.ts', objective: 'Edit a', acceptanceCriteria: ['x'] },
              { taskId: 't2', filePath: 'src/b.ts', objective: 'Edit b', acceptanceCriteria: ['x'] },
              { taskId: 't3', filePath: 'contracts/c.ts', objective: 'Edit c', acceptanceCriteria: ['x'] },
            ],
          },
        }),
        ...['t1', 't2', 't3'].map((taskId, index) =>
          delegation(2 + index, 'task_delegated', {
            planId: 'plan-1',
            taskId,
            childRunId: `child-${taskId}`,
            nodeId: 'node-1',
            filePath: ['src/a.ts', 'src/b.ts', 'contracts/c.ts'][index],
          }),
        ),
        delegation(6, 'child_run_completed', {
          planId: 'plan-1',
          taskId: 't1',
          childRunId: 'child-t1',
          status: 'complete',
        }),
        delegation(7, 'child_run_completed', {
          planId: 'plan-1',
          taskId: 't2',
          childRunId: 'child-t2',
          status: 'error',
          failureCategory: 'verify_failed',
        }),
      ],
      true,
    )
    const [root, ...children] = tree.decisions
    expect(root).toMatchObject({
      scale: 'direction',
      kind: 'decomposition',
      title: 'Split the auth change',
      why: 'Three files change independently',
    })
    expect(children).toHaveLength(3)
    expect(children.every((child) => child.parentId === root!.id && child.scale === 'design')).toBe(
      true,
    )
    expect(children[0]!.title).toBe('Edit a')
    expect(children[0]!.status).toBe('realized')
    expect(children[1]!.status).toBe('failed')
    expect(children[2]!.status).toBe('pending')
    expect(root!.status).toBe('failed')
    expect(root!.importance.key).toBe(true)
    expect(root!.importance.reasons).toEqual(expect.arrayContaining(['direction', 'manyChildren']))
  })

  it('records "no change needed" as a scope decision instead of an unfinished approach', () => {
    const tree = project(
      [
        action(1, 'edit_plan_created', {
          path: 'src/a.ts',
          objective: 'Already correct',
          anchors: [],
          acceptanceCriteria: [],
          rationale: 'The guard already exists',
          changeRequired: false,
        }),
      ],
      [],
      false,
    )
    expect(tree.decisions[0]).toMatchObject({
      scale: 'direction',
      kind: 'scope',
      status: 'realized',
    })
  })

  it('caps key highlights so they stay rare', () => {
    // Eight independent failed approaches would all score >= threshold.
    const actions: AgentActionEvent[] = []
    for (let i = 0; i < 8; i += 1) {
      actions.push(editPlan(i * 3, `contracts/f${i}.ts`))
      actions.push(action(i * 3 + 1, 'apply_result', { filesWritten: [`contracts/f${i}.ts`], outcome: 'rejected' }))
    }
    const tree = project(actions)
    const keys = tree.decisions.filter((d) => d.importance.key)
    expect(tree.decisions.length).toBe(8)
    expect(keys.length).toBeLessThanOrEqual(Math.ceil(8 * 0.25))
    expect(keys.length).toBeGreaterThan(0)
  })

  it('scores destructive and public-surface changes as key with a stated reason', () => {
    const tree = project([
      editPlan(1, 'contracts/events.ts'),
      action(2, 'decision_summary', { summary: 'Drop the old schema file' }),
      action(3, 'diff_proposed', {
        files: [{ path: 'contracts/old.ts', operation: 'delete' }],
      }),
    ])
    const impl = tree.decisions[1]!
    expect(impl.importance.reasons).toEqual(expect.arrayContaining(['destructive', 'publicSurface']))
    expect(tree.decisions.some((d) => d.importance.key)).toBe(true)
  })

  it('never reads reasoning events, even if they are mixed into the stream', () => {
    const secret = 'PRIVATE CHAIN OF THOUGHT'
    const reasoning = {
      eventId: 'r1',
      runId: 'run-1',
      timestamp: at(1),
      type: 'provider_reasoning',
      phaseId: 'p',
      content: secret,
      payload: { content: secret },
    } as unknown as AgentActionEvent
    const tree = project([reasoning, editPlan(2, 'src/a.ts')])
    expect(JSON.stringify(tree)).not.toContain(secret)
  })
})

describe('isPublicSurfacePath', () => {
  it('recognises contracts, schemas, migrations, package and env files', () => {
    for (const path of [
      'projectos/contracts/events.ts',
      'src/schema/user.ts',
      'db/migrations/001.sql',
      'package.json',
      'apps/web/tsconfig.app.json',
      '.env.local',
    ]) {
      expect(isPublicSurfacePath(path), path).toBe(true)
    }
    expect(isPublicSurfacePath('src/components/Button.tsx')).toBe(false)
  })
})

describe('flattenDecisionRows', () => {
  const tree = project([
    editPlan(1, 'src/a.ts'),
    action(2, 'decision_summary', { summary: 'Impl' }),
    action(3, 'diff_proposed', { files: [{ path: 'src/a.ts', operation: 'modify' }] }),
    action(4, 'apply_result', { filesWritten: ['src/a.ts'], outcome: 'applied' }),
  ])

  it('opens Direction/Design and closes Implementation by default', () => {
    const rows = flattenDecisionRows(tree)
    expect(rows.map((row) => `${row.type}:${row.depth}`)).toEqual(['decision:0', 'decision:1'])
    expect(rows[1]!.expanded).toBe(false)
    expect(rows[1]!.hasChildren).toBe(true)
  })

  it('shows evidence leaves once an implementation node is toggled open', () => {
    const impl = tree.decisions[1]!
    const rows = flattenDecisionRows(tree, { toggled: new Set([impl.id]) })
    expect(rows.map((row) => row.type)).toEqual(['decision', 'decision', 'evidence', 'evidence'])
  })

  it('can collapse a design node by toggling it', () => {
    const rows = flattenDecisionRows(tree, { toggled: new Set([tree.decisions[0]!.id]) })
    expect(rows).toHaveLength(1)
  })

  it('key-only keeps just key decisions and the path to them', () => {
    const noKey = flattenDecisionRows(tree, { keyOnly: true })
    expect(noKey).toHaveLength(0)

    const keyed = project([
      editPlan(1, 'contracts/a.ts'),
      action(2, 'decision_summary', { summary: 'Delete it' }),
      action(3, 'diff_proposed', { files: [{ path: 'contracts/a.ts', operation: 'delete' }] }),
    ])
    const rows = flattenDecisionRows(keyed, { keyOnly: true })
    expect(rows.length).toBeGreaterThan(0)
    expect(rows.every((row) => row.type === 'decision' && row.decision.subtreeHasKey)).toBe(true)
  })
})

describe('projectAgentPoolSpans → decisions', () => {
  it('attaches the decision tree to a lane projection', () => {
    const actions = [
      editPlan(1, 'src/a.ts'),
      action(2, 'decision_summary', { summary: 'Impl' }),
    ]
    const result = projectAgentPoolSpans({
      title: 'Task',
      status: 'running',
      steps: [],
      actions,
      currentAction: 'now',
      taskId: 'task-1',
      originMs: ORIGIN,
      agentRunId: 'run-1',
    })
    expect(result.decisions?.decisions).toHaveLength(2)
    // The existing timeline projection is unaffected.
    expect(result.trace.spans.length).toBeGreaterThan(0)
  })
})
