import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import type { AgentActionEvent } from '@contracts/index'
import en from '../../../i18n/locales/en'
import zh from '../../../i18n/locales/zh'
import AgentPoolDecisionPath from './AgentPoolDecisionPath'
import AgentPoolDecisionTree from './AgentPoolDecisionTree'
import AgentPoolRowExpand from './AgentPoolRowExpand'
import { projectAgentDecisions, type AgentDecisionTree } from './projectAgentPoolDecisions'
import type { AgentPoolTask } from './projectAgentPool'

const ORIGIN = Date.parse('2026-01-01T00:00:00.000Z')
let seq = 0

function action(second: number, type: string, payload: unknown): AgentActionEvent {
  seq += 1
  return {
    eventId: `ui-evt-${seq}`,
    runId: 'run-ui',
    timestamp: new Date(ORIGIN + second * 1000).toISOString(),
    type,
    payload,
  } as unknown as AgentActionEvent
}

function treeOf(actions: AgentActionEvent[], live = false): AgentDecisionTree {
  const tree = projectAgentDecisions({ runId: 'run-ui', actions, originMs: ORIGIN, live })
  if (!tree) throw new Error('expected a tree')
  return tree
}

const quiet = treeOf([
  action(1, 'edit_plan_created', {
    path: 'src/a.ts',
    objective: 'Guard the empty case',
    anchors: [],
    acceptanceCriteria: [],
    rationale: 'Cheapest fix',
  }),
  action(2, 'decision_summary', { summary: 'Early return when empty' }),
  action(3, 'diff_proposed', { files: [{ path: 'src/a.ts', operation: 'modify', additions: 4, deletions: 1 }] }),
  action(4, 'apply_result', { filesWritten: ['src/a.ts'], outcome: 'applied' }),
  action(5, 'verification_result', { command: 'npm test', status: 'passed' }),
])

const keyed = treeOf([
  action(1, 'edit_plan_created', {
    path: 'contracts/events.ts',
    objective: 'Remove the legacy event',
    anchors: [],
    acceptanceCriteria: [],
    rationale: 'Nothing emits it any more',
  }),
  action(2, 'decision_summary', { summary: 'Delete legacy event schema' }),
  action(3, 'diff_proposed', { files: [{ path: 'contracts/legacy.ts', operation: 'delete' }] }),
])

describe('AgentPoolDecisionTree', () => {
  it('renders decisions as a list of rows with outcome, not time bars', () => {
    const markup = renderToStaticMarkup(<AgentPoolDecisionTree tree={quiet} />)
    expect(markup).toContain('role="list"')
    expect(markup).toContain('Guard the empty case')
    expect(markup).toContain('data-scale="design"')
    // The design node shows the realised outcome: +4 −1 and a passed verification.
    expect(markup).toContain('+4')
    expect(markup).toContain('data-verify="passed"')
    // No proportional time bars, no axis.
    expect(markup).not.toMatch(/width:[\d.]+%/)
    expect(markup).not.toContain('axisTick')
  })

  it('keeps Implementation collapsed: its evidence is not listed until opened', () => {
    const markup = renderToStaticMarkup(<AgentPoolDecisionTree tree={quiet} />)
    expect(markup).toContain('Early return when empty')
    expect(markup).not.toContain('npm test')
  })

  it('highlights a key decision with a data attribute, a badge and the reason source', () => {
    const markup = renderToStaticMarkup(<AgentPoolDecisionTree tree={keyed} />)
    expect(markup).toContain('data-key="true"')
    expect(markup).toMatch(/<span class="[^"]*keyBadge[^"]*"/)
  })

  it('does not mark ordinary decisions as key', () => {
    const markup = renderToStaticMarkup(<AgentPoolDecisionTree tree={quiet} />)
    expect(markup).not.toContain('data-key="true"')
  })

  it('disables the key-only filter when the run has no key decision', () => {
    const quietMarkup = renderToStaticMarkup(<AgentPoolDecisionTree tree={quiet} />)
    expect(quietMarkup).toMatch(/<button[^>]*disabled=""[^>]*aria-pressed="false"|<button[^>]*aria-pressed="false"[^>]*disabled=""/)
    const keyedMarkup = renderToStaticMarkup(<AgentPoolDecisionTree tree={keyed} />)
    expect(keyedMarkup).not.toMatch(/<button[^>]*disabled=""/)
  })
})

describe('AgentPoolDecisionPath', () => {
  it('renders the current decision as type plus title, not a three-title path', () => {
    const markup = renderToStaticMarkup(
      <AgentPoolDecisionPath tree={quiet} currentAction="Working…" />,
    )
    expect(markup).toContain('role="status"')
    expect(markup).toContain('aria-live="polite"')
    expect(markup).toContain('Early return when empty')
    expect(markup).not.toContain('Guard the empty case')
    expect(markup).toMatch(/Implementation|实现/)
    expect(markup).toContain('data-layer="primary"')
    expect(markup).toContain('data-layer="meta"')
    const titleAt = markup.indexOf('Early return when empty')
    const scaleAt = markup.search(/Implementation|实现/)
    expect(titleAt).toBeGreaterThan(-1)
    expect(scaleAt).toBeGreaterThan(titleAt)
    expect(markup).not.toMatch(/left:|width:[\d.]+%/)
  })

  it('falls back to the current action when no decision exists', () => {
    const markup = renderToStaticMarkup(
      <AgentPoolDecisionPath tree={null} currentAction="Read app/login/page.tsx" />,
    )
    expect(markup).toContain('Read app/login/page.tsx')
    expect(markup).toMatch(/No decision yet|尚未形成决策/)
    const actionAt = markup.indexOf('Read app/login/page.tsx')
    const emptyAt = markup.search(/No decision yet|尚未形成决策/)
    expect(actionAt).toBeGreaterThan(-1)
    expect(emptyAt).toBeGreaterThan(actionAt)
  })
})

function task(decisions: AgentDecisionTree | null): AgentPoolTask {
  return {
    taskId: 'task-ui',
    definitionId: 'def',
    title: 'Edit',
    modelLabel: 'm',
    modelId: null,
    status: 'complete',
    currentAction: 'done',
    runId: 'run-ui',
    chatSessionId: null,
    source: 'root',
    history: [],
    requirementSummary: 'r',
    missionBrief: 'r',
    missionDetail: 'r',
    agent: {
      kind: 'general',
      definitionId: null,
      displayName: 'General Agent',
      roleLabel: null,
      seed: 'general-agent',
      mark: 'G',
    },
    acceptanceCriteria: [],
    flowSteps: [],
    spans: [],
    majorActions: [],
    traceSpans: [],
    trace: null,
    runKpi: { durationMs: 8000, modelCallCount: 2, toolCallCount: 1, errorCount: 0 },
    decisions,
    originMs: ORIGIN,
    poolRunId: null,
    loopSpecId: null,
    acceptance: 'pending',
  }
}

describe('AgentPoolRowExpand decisions', () => {
  const render = (decisions: AgentDecisionTree | null) =>
    renderToStaticMarkup(
      <AgentPoolRowExpand task={task(decisions)} currentAction="done" />,
    )

  it('opens on the nested decision history and demotes Duration behind the rest', () => {
    const markup = render(quiet)
    expect(markup).toContain('Guard the empty case')
    expect(markup).not.toContain('lensBar')
    // Duration is the last run metric, after the model / tool / error counts.
    const labels = [...markup.matchAll(/kpiLabel[^>]*>([^<]*)</g)].map((match) => match[1])
    expect([en.agentFlow.pool.kpiDuration, zh.agentFlow.pool.kpiDuration]).toContain(labels.at(-1))
    expect(labels.length).toBeGreaterThan(5)
  })

  it('shows an honest empty state when the run has no decisions', () => {
    const markup = render(null)
    expect(markup).not.toContain('Guard the empty case')
    expect(markup).toMatch(/No decision yet|尚未形成决策/)
    expect(markup).toContain('done')
  })
})
