import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import type { LoopGraphHead } from '@contracts/index'
import OrganizationLevel from './OrganizationLevel'

const head: LoopGraphHead = {
  id: 'loop_1',
  title: 'Login loop',
  status: 'draft',
  linkedSessionIds: [],
  draftRevision: 1,
  createdAt: '2026-01-01T00:00:00.000Z',
  updatedAt: '2026-01-01T00:00:00.000Z',
}

describe('OrganizationLevel', () => {
  it('lists loops and keeps open/create controls', () => {
    const onOpenLoop = vi.fn()
    const onCreateLoop = vi.fn()
    const html = renderToStaticMarkup(
      <OrganizationLevel
        heads={[head]}
        rail={{ version: 2, entries: [{ kind: 'loop', loopId: 'loop_1' }] }}
        activeDocument={null}
        onOpenLoop={onOpenLoop}
        onCreateLoop={onCreateLoop}
      />,
    )
    expect(html).toContain('data-organization-level')
    expect(html).toContain('data-organization-loop="loop_1"')
    expect(html).toContain('Login loop')
    expect(html).toContain('data-organization-create-loop')
    expect(html.includes('组织') || html.includes('Organization')).toBe(true)
  })
})
