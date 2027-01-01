import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import SandboxControlBar from './SandboxControlBar'
import ModuleShowcase from './ModuleShowcase'
import { isSandboxMode } from '../data/sandboxMode'

vi.mock('../data/sandboxMode', async () => {
  const actual = await vi.importActual<typeof import('../data/sandboxMode')>('../data/sandboxMode')
  return {
    ...actual,
    isSandboxMode: () => true,
  }
})

describe('SandboxControlBar', () => {
  it('renders full workbench and module showcase controls', () => {
    const html = renderToStaticMarkup(
      <SandboxControlBar
        collapsed={false}
        onCollapsedChange={() => {}}
        viewMode="integrated"
        onViewModeChange={() => {}}
        activeModule="workspace-graph"
        onActiveModuleChange={() => {}}
        uiState="populated"
        onUiStateChange={() => {}}
        theme="system"
        onThemeChange={() => {}}
      />,
    )
    expect(html).toContain('Frontend UI Sandbox')
    expect(html).toContain('Full Workbench')
    expect(html).toContain('Module Showcase')
    expect(html).toContain('data-sandbox-control-bar')
  })

  it('hides module chips when collapsed', () => {
    const html = renderToStaticMarkup(
      <SandboxControlBar
        collapsed
        onCollapsedChange={() => {}}
        viewMode="module"
        onViewModeChange={() => {}}
        activeModule="agent-chat"
        onActiveModuleChange={() => {}}
        uiState="populated"
        onUiStateChange={() => {}}
        theme="dark"
        onThemeChange={() => {}}
      />,
    )
    expect(html).toContain('Expand')
    expect(html).not.toContain('Agent Chat')
  })
})

describe('ModuleShowcase', () => {
  it('renders each ui state for a module', () => {
    expect(renderToStaticMarkup(<ModuleShowcase moduleId="center-panel" uiState="populated" />)).toContain(
      'Center Panel',
    )
    expect(renderToStaticMarkup(<ModuleShowcase moduleId="center-panel" uiState="empty" />)).toContain(
      'Empty state',
    )
    expect(renderToStaticMarkup(<ModuleShowcase moduleId="center-panel" uiState="loading" />)).toContain(
      'aria-busy',
    )
    expect(renderToStaticMarkup(<ModuleShowcase moduleId="center-panel" uiState="error" />)).toContain(
      'Error banner',
    )
  })
})

describe('isSandboxMode', () => {
  it('is mockable for sandbox-only code paths', () => {
    expect(isSandboxMode()).toBe(true)
  })
})
