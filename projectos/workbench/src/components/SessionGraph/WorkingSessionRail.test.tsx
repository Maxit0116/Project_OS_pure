import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import type { ChatSessionHead } from '@contracts/index'
import WorkingSessionRail from './WorkingSessionRail'
import type { SessionGraphRailLayout } from './sessionGraphRailLayout'

const head: ChatSessionHead = {
  id: 's1',
  title: 'Login fix',
  createdAt: '2026-08-02T00:00:00.000Z',
  lastUpdatedAt: '2026-08-02T00:00:00.000Z',
  chatMode: 'ask',
  isArchived: false,
  status: 'running',
  classification: 'topic',
  responsibility: '修复登录报错',
  graphId: 'graph_a',
}

const layout: SessionGraphRailLayout = {
  version: 3,
  entries: [{ kind: 'graph', graphId: 'graph_a' }],
}

const noop = () => undefined

const railProps = {
  onOpenGraph: noop,
  onCreate: noop,
  onCreateFolder: noop,
  onRenameFolder: noop,
  onCancelRenameFolder: noop,
  onRemoveGraph: noop,
  onRemoveFolder: noop,
  onGraphPointerDown: noop,
  onFolderPointerDown: noop,
  onPointerMove: noop,
  onPointerUp: noop,
}

describe('WorkingSessionRail', () => {
  it('keeps a collapsed graph rail with create and delete controls', () => {
    const html = renderToStaticMarkup(
      <WorkingSessionRail
        layout={layout}
        heads={[head]}
        activeGraphId="graph_a"
        {...railProps}
      />,
    )
    expect(html).toContain('data-working-session-rail')
    expect(html).toContain('data-expanded="false"')
    expect(html).toContain('data-session-graph-drop="graph"')
    expect(html).toContain('data-graph-id="graph_a"')
    expect(html.includes('移除会话图') || html.includes('Remove graph')).toBe(true)
  })

  it('renders a drop gap while dragging a graph', () => {
    const html = renderToStaticMarkup(
      <WorkingSessionRail
        layout={{
          version: 3,
          entries: [
            { kind: 'graph', graphId: 'graph_a' },
            { kind: 'graph', graphId: 'graph_b' },
          ],
        }}
        heads={[
          head,
          { ...head, id: 's2', title: 'Other', graphId: 'graph_b' },
        ]}
        activeGraphId="graph_a"
        draggingGraphId="graph_a"
        railDropIndex={1}
        {...railProps}
      />,
    )
    expect(html).toContain('data-rail-drop-gap')
  })

  it('keeps folder children mounted but collapsed until revealed', () => {
    const html = renderToStaticMarkup(
      <WorkingSessionRail
        layout={{
          version: 3,
          entries: [
            {
              kind: 'folder',
              id: 'folder_1',
              title: 'Auth',
              children: [{ kind: 'graph', graphId: 'graph_a' }],
            },
          ],
        }}
        heads={[head]}
        activeGraphId="graph_a"
        forceExpanded
        {...railProps}
      />,
    )
    expect(html).toContain('data-folder-revealed="false"')
    expect(html).toContain('data-folder-children')
  })

  it('keeps the sidebar variant permanently expanded with folders revealed', () => {
    const html = renderToStaticMarkup(
      <WorkingSessionRail
        variant="sidebar"
        layout={{
          version: 3,
          entries: [
            {
              kind: 'folder',
              id: 'folder_1',
              title: 'Auth',
              children: [{ kind: 'graph', graphId: 'graph_a' }],
            },
          ],
        }}
        heads={[head]}
        activeGraphId="graph_a"
        {...railProps}
      />,
    )
    expect(html).toContain('data-rail-variant="sidebar"')
    expect(html).toContain('data-expanded="true"')
    expect(html).toContain('data-folder-revealed="true"')
  })

  it('nests workspace items under a graph when expanded', () => {
    const html = renderToStaticMarkup(
      <WorkingSessionRail
        layout={layout}
        heads={[head]}
        activeGraphId="graph_a"
        forceExpanded
        focusWorkspaceId="ws_auth"
        workspaceDocsByGraphId={{
          graph_a: {
            version: '0.1.0',
            graphId: 'graph_a',
            workspaceSeq: 1,
            links: [],
            workspaces: [
              {
                id: 'ws_auth',
                graphId: 'graph_a',
                title: 'Auth',
                colorKey: 'sky',
                memberSessionIds: ['s1'],
                source: 'manual',
                locked: false,
                createdAt: head.createdAt,
                updatedAt: head.lastUpdatedAt,
              },
            ],
          },
        }}
        {...railProps}
      />,
    )
    expect(html).toContain('Auth')
    expect(html).toContain('aria-current="true"')
  })
})
