import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'

import type { SpecialistProposal, SpecialistState } from '@contracts/index'
import { SpecialistCoverageView } from './SpecialistPanel'

const forkProposal: SpecialistProposal = {
  id: 'pbq:ecommerce:business_model',
  playbookId: 'ecommerce',
  topicId: 'business_model',
  kind: 'fork',
  decisionClass: 'directional',
  title: 'Business model',
  why: 'It changes almost every later design decision.',
  question: 'Which model first?',
  options: [
    { id: 'b2c', label: 'Single seller', recommended: true },
    { id: 'marketplace', label: 'Marketplace' },
  ],
  blocking: true,
  reversible: false,
}

function makeState(overrides: Partial<SpecialistState> = {}): SpecialistState {
  return {
    playbook: {
      id: 'ecommerce',
      domain: 'ecommerce',
      name: 'E-commerce',
      description: 'Online store basics',
      specialistName: 'E-commerce Specialist',
      specialistRoleLabel: 'E-commerce Specialist',
      topicCount: 20,
      source: 'llm_draft',
      reviewStatus: 'unreviewed',
    },
    autonomy: 'standard',
    topics: [
      {
        topicId: 'business_model',
        title: 'Business model',
        phase: 'discover',
        decisionClass: 'directional',
        status: 'gap',
        evidencePaths: [],
      },
      {
        topicId: 'user_accounts',
        title: 'User accounts',
        phase: 'foundation',
        decisionClass: 'routine',
        status: 'defaulted',
        evidencePaths: [],
        decision: {
          topicId: 'user_accounts',
          kind: 'adopted',
          choice: 'Email + password with verification',
          decidedBy: 'agent_default',
          acknowledged: false,
          reversible: true,
          createdAt: '2026-12-22T00:00:00.000Z',
        },
      },
    ],
    counts: { total: 20, resolved: 5, gap: 14, resolvedPercent: 25 },
    nextUp: [forkProposal],
    agentDefaults: [],
    specialistDraft: {
      displayName: 'E-commerce Specialist',
      roleLabel: 'E-commerce Specialist',
      instructions: 'You are an e-commerce practitioner.',
      playbookIds: ['ecommerce'],
    },
    ...overrides,
  }
}

function render(
  view: SpecialistState,
  props: Partial<Parameters<typeof SpecialistCoverageView>[0]> = {},
) {
  return renderToStaticMarkup(
    <SpecialistCoverageView
      view={view}
      expanded
      onToggle={vi.fn()}
      milestone={null}
      error={null}
      onResolve={vi.fn()}
      onSetAutonomy={vi.fn()}
      onSetReviewed={vi.fn()}
      {...props}
    />,
  )
}

// renderToStaticMarkup reads the store's initial state, i.e. the default (zh) locale.
describe('SpecialistCoverageView', () => {
  it('shows coverage, the AI-draft badge and a fork proposal with the recommended option', () => {
    const html = render(makeState())
    expect(html).toContain('E-commerce Specialist')
    expect(html).toContain('已覆盖 5/20')
    expect(html).toContain('aria-valuenow="25"')
    expect(html).toContain('AI 起草 · 待审')
    expect(html).toContain('Single seller')
    expect(html).toContain('推荐')
    expect(html).toContain('较难撤销')
    expect(html).toContain('标记为已审校')
  })

  it('lists agent-applied defaults with acknowledge and undo, and shows reviewed state', () => {
    const base = makeState()
    const html = render(
      makeState({
        agentDefaults: [base.topics[1]!],
        nextUp: [],
        playbook: { ...base.playbook, reviewStatus: 'reviewed', reviewedAt: '2026-12-22T00:00:00.000Z' },
      }),
    )
    expect(html).toContain('Email + password with verification')
    expect(html).toContain('知晓')
    expect(html).toContain('撤销')
    expect(html).toContain('暂时没有紧急事项')
    expect(html).toContain('已审校')
    expect(html).not.toContain('AI 起草 · 待审')
    expect(html).toContain('撤销审校')
  })

  it('renders the milestone review banner only when provided, and collapses the body', () => {
    expect(render(makeState(), { milestone: { delta: 2 } })).toContain('又有 2 个主题已覆盖')
    expect(render(makeState())).not.toContain('data-testid="specialist-milestone"')
    const collapsed = render(makeState(), { expanded: false })
    expect(collapsed).toContain('aria-expanded="false"')
    expect(collapsed).not.toContain('建议下一步')
  })
})
