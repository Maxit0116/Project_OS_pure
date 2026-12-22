import { renderToStaticMarkup } from 'react-dom/server'
import { beforeEach, describe, expect, it } from 'vitest'
import { useWorkbenchStore } from '../../state/workbenchStore'
import MarketplaceKindRail from './MarketplaceKindRail'
import { visibleMarketplaceTabs } from './marketplaceKinds'

describe('MarketplaceKindRail', () => {
  beforeEach(() => {
    useWorkbenchStore.setState({ locale: 'en' })
  })

  it('renders a vertical icon tablist for every marketplace category', () => {
    const html = renderToStaticMarkup(
      <MarketplaceKindRail
        tabs={visibleMarketplaceTabs()}
        activeId="rules"
        installedCountByTab={{
          mcp: 0,
          skills: 0,
          rules: 2,
          agents: 0,
          workflows: 0,
          stencils: 0,
        }}
        showInstalledCounts={false}
        onSelectTab={() => undefined}
        onSelectAssets={() => undefined}
      />,
    )

    expect(html).toContain('role="tablist"')
    expect(html).toContain('aria-orientation="vertical"')
    expect(html).toContain('aria-label="MCP"')
    expect(html).toContain('aria-label="Skills"')
    expect(html).toContain('aria-label="Rules"')
    expect(html).toContain('aria-label="Agents"')
    expect(html).toContain('aria-label="Workflows"')
    expect(html).toContain('aria-label="Stencils"')
    expect(html).toContain('aria-selected="true"')
    expect(html).toContain('<svg')
    expect(html).not.toContain('>MCP<')
    expect(html).not.toContain('>Rules<')
  })
})
