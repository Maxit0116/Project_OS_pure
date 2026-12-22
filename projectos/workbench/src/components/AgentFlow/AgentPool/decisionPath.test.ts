import { describe, expect, it } from 'vitest'
import type { AgentActionEvent, AgentDelegationEvent } from '@contracts/index'
import { currentDecisionFocus } from './decisionPath'
import { projectAgentDecisions, type AgentDecisionTree } from './projectAgentPoolDecisions'

const ORIGIN = Date.parse('2026-01-01T00:00:00.000Z')
let seq = 0

function action(
  second: number,
  type: AgentActionEvent['type'],
  payload: unknown,
): AgentActionEvent {
  seq += 1
  return {
    eventId: `path-evt-${seq}`,
    runId: 'run-path',
    timestamp: new Date(ORIGIN + second * 1000).toISOString(),
    type,
    payload,
  } as unknown as AgentActionEvent
}

function delegation(
  second: number,
  type: AgentDelegationEvent['type'],
  payload: unknown,
): AgentDelegationEvent {
  seq += 1
  return {
    eventId: `path-del-${seq}`,
    runId: 'run-path',
    timestamp: new Date(ORIGIN + second * 1000).toISOString(),
    type,
    payload,
  } as unknown as AgentDelegationEvent
}

function treeOf(
  actions: AgentActionEvent[],
  delegationEvents: AgentDelegationEvent[] = [],
  live = false,
): AgentDecisionTree {
  const tree = projectAgentDecisions({
    runId: 'run-path',
    actions,
    delegation: delegationEvents,
    originMs: ORIGIN,
    live,
  })
  if (!tree) throw new Error('expected a decision tree')
  return tree
}

describe('currentDecisionFocus', () => {
  it('picks the latest live leaf on a finished run', () => {
    const tree = treeOf(
      [
        action(3, 'edit_plan_created', {
          path: 'app/login/page.tsx',
          objective: 'Update the login heading',
          anchors: [],
          acceptanceCriteria: [],
          rationale: 'Copy owns the heading',
        }),
        action(4, 'decision_summary', { summary: 'Rewrite the heading' }),
      ],
      [
        delegation(1, 'plan_created', {
          plan: {
            planId: 'plan-1',
            objective: 'Clarify login heading and session handoff',
            rationale: 'Auth owns both files',
            tasks: [
              { taskId: 't1', filePath: 'app/login/page.tsx', objective: 'Update heading' },
              { taskId: 't2', filePath: 'lib/session.ts', objective: 'Keep cookie path' },
            ],
          },
        }),
        delegation(2, 'task_delegated', {
          planId: 'plan-1',
          taskId: 't1',
          childRunId: 'child-1',
          filePath: 'app/login/page.tsx',
        }),
      ],
    )

    const focus = currentDecisionFocus(tree)
    expect(focus?.kind).toBe('decision')
    expect(focus?.scale).toBe('implementation')
    expect(focus?.decision?.title).toBe('Rewrite the heading')
    expect(focus?.total).toBeGreaterThan(1)
  })

  it('prefers the deepest pending decision on a live run', () => {
    const tree = treeOf(
      [
        action(1, 'edit_plan_created', {
          path: 'src/a.ts',
          objective: 'Guard the empty case',
          anchors: [],
          acceptanceCriteria: [],
        }),
      ],
      [],
      true,
    )
    const focus = currentDecisionFocus(tree, { live: true })
    expect(focus?.kind).toBe('decision')
    expect(focus?.scale).toBe('design')
    expect(focus?.decision?.title).toBe('Guard the empty case')
    expect(focus?.decision?.status).toBe('pending')
  })

  it('waits for the next scale when a live run has finished the current one', () => {
    const tree = treeOf(
      [
        action(1, 'edit_plan_created', {
          path: 'src/a.ts',
          objective: 'Guard the empty case',
          anchors: [],
          acceptanceCriteria: [],
        }),
        action(2, 'apply_result', { filesWritten: ['src/a.ts'], outcome: 'applied' }),
      ],
      [],
      true,
    )
    const focus = currentDecisionFocus(tree, { live: true })
    expect(focus?.kind).toBe('waiting')
    expect(focus?.scale).toBe('implementation')
    expect(focus?.id).toBe('waiting:implementation')
  })

  it('counts live decisions without listing sibling titles', () => {
    const tree = treeOf(
      [],
      [
        delegation(1, 'plan_created', {
          plan: {
            planId: 'plan-1',
            objective: 'Split the auth edit',
            tasks: [
              { taskId: 't1', filePath: 'a.ts', objective: 'Edit A' },
              { taskId: 't2', filePath: 'b.ts', objective: 'Edit B' },
            ],
          },
        }),
        delegation(2, 'task_delegated', {
          planId: 'plan-1',
          taskId: 't1',
          childRunId: 'c1',
          filePath: 'a.ts',
        }),
        delegation(3, 'task_delegated', {
          planId: 'plan-1',
          taskId: 't2',
          childRunId: 'c2',
          filePath: 'b.ts',
        }),
      ],
    )
    const focus = currentDecisionFocus(tree)
    expect(focus?.kind).toBe('decision')
    expect(focus?.scale).toBe('design')
    expect(focus?.total).toBe(3)
    expect(['Edit A', 'Edit B']).toContain(focus?.decision?.title)
  })
})
