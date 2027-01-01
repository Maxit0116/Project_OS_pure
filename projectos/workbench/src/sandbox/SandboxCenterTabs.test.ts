import { afterEach, describe, expect, it } from 'vitest'
import { useChatSessionStore } from '../state/chatSessionStore'
import { useWorkbenchStore } from '../state/workbenchStore'

afterEach(() => {
  useWorkbenchStore.setState({
    centerTab: 'function-map',
    openCenterTabs: ['function-map', 'code'],
    centerTabHistory: ['function-map'],
    settingsOpen: false,
    phase: 'ready',
  })
  useChatSessionStore.getState().syncCenterTabBridges('function-map')
})

describe('Sandbox CenterTabs compatibility', () => {
  it('routes sandbox module launches through openCenterTab without floating overlays', () => {
    useWorkbenchStore.getState().openCenterTab('marketplace')
    expect(useWorkbenchStore.getState().centerTab).toBe('marketplace')
    expect(useWorkbenchStore.getState().openCenterTabs).toContain('marketplace')
    expect(useChatSessionStore.getState().marketplaceOpen).toBe(true)
    expect(useChatSessionStore.getState().canvasOverlay).toBe('none')

    useWorkbenchStore.getState().openCenterTab('agent-flow')
    expect(useWorkbenchStore.getState().centerTab).toBe('agent-flow')
    expect(useChatSessionStore.getState().agentFlowOpen).toBe(true)

    useWorkbenchStore.getState().closeCenterTab('marketplace')
    expect(useWorkbenchStore.getState().openCenterTabs.includes('marketplace')).toBe(false)
    expect(useWorkbenchStore.getState().centerTab).toBe('agent-flow')
  })
})
