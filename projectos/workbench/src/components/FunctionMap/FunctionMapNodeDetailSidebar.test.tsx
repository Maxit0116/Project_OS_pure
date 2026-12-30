import { renderToStaticMarkup } from 'react-dom/server'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { FunctionalNode } from '@contracts/index'
import { useWorkbenchStore } from '../../state/workbenchStore'
import { FunctionMapProvider } from './FunctionMapContext'
import FunctionMapNodeDetailSidebar from './FunctionMapNodeDetailSidebar'

vi.mock('./C4NodeDetailDrawer', () => ({
  default: function MockC4NodeDetailDrawer({
    node,
    layout,
  }: {
    node: FunctionalNode | null
    layout?: string
  }) {
    if (!node) return null
    return (
      <div data-testid="c4-node-detail-drawer" data-layout={layout}>
        {node.name}
      </div>
    )
  },
}))

function node(id: string, name: string): FunctionalNode {
  return {
    id,
    type: 'capability',
    name,
    status: 'active',
    description: name,
    summary: name,
    responsibility: `${name} responsibility`,
    elementType: 'component',
    level: 'component',
    layer: 'application',
    linkedFiles: [],
    upstream: [],
    downstream: [],
    confidence: 1,
    tags: [],
    children: [],
    refs: [],
  }
}

const nodes = [node('cmp_checkout', 'Checkout'), node('cmp_catalog', 'Catalog')]

function renderSidebar(selectedNodeId: string | null) {
  useWorkbenchStore.setState({
    selectedNodeId,
    graph: null,
  })
  return renderToStaticMarkup(
    <FunctionMapProvider
      nodes={nodes}
      edges={[]}
      selectedNodeId={selectedNodeId}
      onSelectNode={() => undefined}
      onClearSelection={() => undefined}
    >
      <FunctionMapNodeDetailSidebar onClose={() => undefined} />
    </FunctionMapProvider>,
  )
}

afterEach(() => {
  useWorkbenchStore.setState({
    selectedNodeId: null,
    graph: null,
  })
})

describe('FunctionMapNodeDetailSidebar inspector modes', () => {
  it('shows map overview without nested node-detail chrome', () => {
    const html = renderSidebar(null)
    expect(html).toContain('data-inspector-mode="map"')
    expect(html).toContain('功能地图')
    expect(html).toContain('节点')
    expect(html).toContain('在功能地图上选中节点后，可在此查看详情。')
    expect(html).not.toContain('c4-node-detail-drawer')
    expect(html).not.toContain('关闭详情')
    expect(html).toContain('aria-label="关闭"')
  })

  it('shows the selected node as inspector attributes, not a nested card', () => {
    const html = renderSidebar('cmp_checkout')
    expect(html).toContain('data-inspector-mode="node"')
    expect(html).toContain('Checkout')
    expect(html).toContain('data-testid="c4-node-detail-drawer"')
    expect(html).toContain('data-layout="sidebar"')
    expect(html).not.toContain('关闭详情')
    expect(html).toContain('aria-label="关闭"')
  })
})
