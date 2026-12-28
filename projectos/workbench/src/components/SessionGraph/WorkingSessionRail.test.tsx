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

describe('WorkingSessionRail session hierarchy', () => {
  const child: ChatSessionHead = { ...head, id: 's2', title: 'Child branch', responsibility: undefined, parentSessionId: 's1', status: 'idle' }
  const grandchild: ChatSessionHead = { ...child, id: 's3', title: 'Deep branch', parentSessionId: 's2' }
  const other: ChatSessionHead = { ...head, id: 's4', title: 'Separate graph', responsibility: undefined, graphId: 'graph_b' }

  it('reveals the active session and its ancestors in the docked sidebar', () => {
    const html = renderToStaticMarkup(
      <WorkingSessionRail
        variant="sidebar"
        layout={{ version: 3, entries: [...layout.entries, { kind: 'graph', graphId: 'graph_b' }] }}
        heads={[head, child, grandchild, other]}
        activeGraphId="graph_a"
        activeSessionId="s3"
        onOpenSession={noop}
        {...railProps}
      />,
    )
    expect(html).toContain('data-rail-session="s1"')
    expect(html).toContain('data-rail-session="s2"')
    const selected = (html.match(/<button\b[^>]*>/g) ?? []).filter((button) =>
      button.includes('aria-current="true"'),
    )
    expect(selected).toHaveLength(1)
    expect(selected[0]).toContain('aria-label="Deep branch"')
    expect(html).not.toContain('data-rail-session="s4"')
  })

  it('keeps deeper branches collapsed until they are needed', () => {
    const html = renderToStaticMarkup(
      <WorkingSessionRail
        variant="sidebar"
        layout={layout}
        heads={[head, child, grandchild]}
        activeGraphId="graph_a"
        onOpenSession={noop}
        {...railProps}
      />,
    )
    expect(html).toContain('data-rail-session="s2"')
    expect(html).not.toContain('data-rail-session="s3"')
  })

  it('shows sessions inside their workspaces', () => {
    const html = renderToStaticMarkup(
      <WorkingSessionRail
        variant="sidebar"
        layout={layout}
        heads={[head, child, grandchild]}
        activeGraphId="graph_a"
        activeSessionId="s3"
        focusWorkspaceId="ws"
        onOpenSession={noop}
        workspaceDocsByGraphId={{
          graph_a: {
            version: '0.1.0',
            graphId: 'graph_a',
            workspaceSeq: 1,
            links: [],
            workspaces: [{
              id: 'ws',
              graphId: 'graph_a',
              title: 'Workspace',
              colorKey: 'sky',
              memberSessionIds: ['s2', 's3'],
              source: 'manual',
              locked: false,
              createdAt: head.createdAt,
              updatedAt: head.lastUpdatedAt,
            }],
          },
        }}
        {...railProps}
      />,
    )
    expect(html.indexOf('data-rail-session="s2"')).toBeGreaterThan(html.indexOf('aria-label="Workspace"'))
    expect(html.match(/data-rail-session="s2"/g)).toHaveLength(1)
    expect(html).toContain('data-rail-session="s1"')
    expect(html).toContain('data-rail-session="s3"')
  })
})
