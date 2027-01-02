import type { ReactNode } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import AgentEditSummaryBar from './AgentEditSummaryBar'

vi.mock('../../i18n', () => ({
  useI18n: () => ({
    ts: (key: string, vars?: Record<string, string | number>) => {
      if (key === 'pendingChanges.editSummaryFiles') return `${vars?.count ?? 0} files changed`
      if (key === 'pendingChanges.editSummaryReview') return 'Review Diff'
      if (key === 'pendingChanges.editSummaryLabel') return 'Agent edits'
      return key
    },
  }),
}))

vi.mock('../ui/Button', () => ({
  default: ({ children, onClick, className }: {
    children?: ReactNode
    onClick?: () => void
    className?: string
  }) => (
    <button type="button" className={className} onClick={onClick}>
      {children}
    </button>
  ),
}))

describe('AgentEditSummaryBar', () => {
  it('renders file count, line stats, and review action', () => {
    const html = renderToStaticMarkup(
      <AgentEditSummaryBar fileCount={3} added={12} removed={4} onReview={() => {}} />,
    )
    expect(html).toContain('data-agent-edit-summary')
    expect(html).toContain('3 files changed')
    expect(html).toContain('+12')
    expect(html).toContain('-4')
    expect(html).toContain('Review Diff')
  })
})
