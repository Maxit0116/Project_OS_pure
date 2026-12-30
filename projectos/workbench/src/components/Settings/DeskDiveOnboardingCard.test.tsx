import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'

import DeskDiveOnboardingCard from './DeskDiveOnboardingCard'

describe('DeskDiveOnboardingCard', () => {
  it('renders onboarding when DeskDive / MCP are missing', () => {
    const html = renderToStaticMarkup(
      <DeskDiveOnboardingCard mcpServers={[]} platform="MacIntel" deskDiveInstalled={false} />,
    )
    expect(html).toContain('data-deskdive-onboarding')
    expect(html).toMatch(/DeskDive|Screen Recording|Accessibility|install/i)
  })

  it('hides when DeskDive is ready and permissions look ok', () => {
    const html = renderToStaticMarkup(
      <DeskDiveOnboardingCard
        mcpServers={[
          {
            id: 'deskdive',
            name: 'DeskDive',
            enabled: true,
            transport: 'stdio',
            command: 'deskdive',
            args: ['mcp'],
          },
        ]}
        platform="MacIntel"
        deskDiveInstalled
      />,
    )
    expect(html).toBe('')
  })
})
