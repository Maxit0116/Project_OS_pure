import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import type { SessionWorkspaceCanvasWorkspaceNode } from '@contracts/index'
import SessionWorkspaceSummaryNode from './SessionWorkspaceSummaryNode'

const node: SessionWorkspaceCanvasWorkspaceNode = {
  kind: 'workspace',
  id: 'ws_auth',
  title: 'Auth',
  colorKey: 'sky',
  summary: {
    workspaceId: 'ws_auth',
    title: 'Auth',
    colorKey: 'sky',
    parentWorkspaceId: null,
    responsibility: 'Token refresh and login redirect',
    highlights: ['Keep the callback', 'Refresh tokens'],
    status: 'running',
    sessionCount: 3,
    childWorkspaceCount: 1,
    pendingCount: 1,
  },
}

describe('SessionWorkspaceSummaryNode', () => {
  it('renders a development-object summary with live status and counts', () => {
    const html = renderToStaticMarkup(
      <SessionWorkspaceSummaryNode
        node={node}
        x={12}
        y={24}
        width={268}
        height={148}
        selected={false}
        dimmed={false}
        onOpen={() => undefined}
      />,
    )
    expect(html).toContain('data-session-workspace="ws_auth"')
    expect(html).toContain('Auth')
    expect(html).toContain('Token refresh and login redirect')
    expect(html).toContain('Keep the callback')
  })
})
