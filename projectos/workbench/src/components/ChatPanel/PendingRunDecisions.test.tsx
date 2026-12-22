import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import type { RunDecision } from '@contracts/index'
import PendingRunDecisions from './PendingRunDecisions'

const pending: RunDecision = {
  version: '0.1.0',
  id: 'decision_pending',
  projectId: 'project',
  rootRunId: 'run',
  runId: 'run',
  kind: 'scope_change',
  question: 'Approve the additional settings file?',
  options: [{ id: 'approve', label: 'Approve' }, { id: 'decline', label: 'Decline' }],
  recommendation: 'Approve because the preference is required.',
  status: 'pending',
  revision: 1,
  createdAt: '2026-10-27T00:00:00.000Z',
}

describe('PendingRunDecisions', () => {
  it('shows pending options and answered history from the same records', () => {
    const answered: RunDecision = {
      ...pending,
      id: 'decision_answered',
      status: 'resolved',
      revision: 2,
      answer: { optionId: 'approve', text: 'Use the existing preference.' },
      resolvedAt: '2026-10-27T00:01:00.000Z',
    }
    const html = renderToStaticMarkup(
      <PendingRunDecisions
        decisions={[pending, answered]}
        resolvingIds={[]}
        onResolve={vi.fn()}
      />,
    )
    expect(html).toContain('Approve the additional settings file?')
    expect(html).toContain('Approve')
    expect(html).toContain('data-pending-confirm="decision:decision_pending"')
    expect(html).toMatch(/<summary>[^<]*[（(]1[）)]<\/summary>/u)
    expect(html).toContain('Use the existing preference.')
  })

  it('marks a decision reached from a notification, including answered history', () => {
    const answered = { ...pending, status: 'resolved' as const, answer: { optionId: 'approve' } }
    const html = renderToStaticMarkup(
      <PendingRunDecisions
        decisions={[answered]}
        resolvingIds={[]}
        focusedDecisionId={answered.id}
        onResolve={vi.fn()}
      />,
    )
    expect(html).toContain('data-decision-id="decision_pending"')
    expect(html).toContain('data-focused="true"')
    expect(html).toContain('Approve the additional settings file?')
  })

  it('disables actions while submitting and keeps the card out of answered history', () => {
    const submitting: RunDecision = { ...pending, status: 'submitting' }
    const html = renderToStaticMarkup(
      <PendingRunDecisions
        decisions={[submitting]}
        resolvingIds={[submitting.id]}
        onResolve={vi.fn()}
      />,
    )
    expect(html).toContain('data-decision-status="submitting"')
    expect(html).toContain('data-submitting-badge')
    expect(html).toContain('disabled')
    expect(html).not.toContain('data-pending-confirm=')
    expect(html).not.toMatch(/<summary>/u)
  })

  it('separates expired decisions from answered history with an expired badge', () => {
    const answered: RunDecision = {
      ...pending,
      id: 'decision_answered',
      status: 'resolved',
      revision: 2,
      answer: { optionId: 'approve' },
      resolvedAt: '2026-10-27T00:01:00.000Z',
    }
    const expired: RunDecision = {
      ...pending,
      id: 'decision_expired',
      status: 'expired',
      revision: 2,
      resolvedAt: '2026-10-27T00:02:00.000Z',
    }
    const html = renderToStaticMarkup(
      <PendingRunDecisions
        decisions={[pending, answered, expired]}
        resolvingIds={[]}
        onResolve={vi.fn()}
      />,
    )
    expect(html).toContain('data-expired-badge')
    expect(html).toContain('data-decision-status="expired"')
    expect(html).toContain('decision_expired')
    // Answered and expired are separate <details> groups (not lumped together).
    expect(html.match(/<summary>/g)?.length).toBe(2)
    expect(html).toMatch(/Answered decisions|已回答决定/u)
    expect(html).toMatch(/Expired decisions|已失效决定/u)
  })

  it('shows the restored-pending banner and hides it once those ids are settled', () => {
    const withBanner = renderToStaticMarkup(
      <PendingRunDecisions
        decisions={[pending]}
        resolvingIds={[]}
        restoredPendingDecisionIds={[pending.id]}
        onFocusRestored={vi.fn()}
        onResolve={vi.fn()}
      />,
    )
    expect(withBanner).toContain('data-restored-pending-banner')

    const resolved: RunDecision = {
      ...pending,
      status: 'resolved',
      revision: 2,
      answer: { optionId: 'approve' },
      resolvedAt: '2026-10-27T00:01:00.000Z',
    }
    const withoutBanner = renderToStaticMarkup(
      <PendingRunDecisions
        decisions={[resolved]}
        resolvingIds={[]}
        restoredPendingDecisionIds={[resolved.id]}
        onFocusRestored={vi.fn()}
        onResolve={vi.fn()}
      />,
    )
    expect(withoutBanner).not.toContain('data-restored-pending-banner')
  })
})
