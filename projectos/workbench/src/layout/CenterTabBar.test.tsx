import { renderToStaticMarkup } from 'react-dom/server'
import { afterEach, describe, expect, it } from 'vitest'
import { useChatSessionStore } from '../state/chatSessionStore'
import { useWorkbenchStore } from '../state/workbenchStore'
import CenterTabBar from './CenterTabBar'

afterEach(() => {
  useWorkbenchStore.setState({
    centerTab: 'function-map',
    openCenterTabs: ['function-map', 'code'],
    centerTabHistory: ['function-map'],
    flowStatus: 'idle',
    refineLoading: false,
  })
  useChatSessionStore.getState().syncCenterTabBridges('function-map')
})

describe('CenterTabBar', () => {
  it('renders the pinned tab strip from the server snapshot', () => {
    // renderToStaticMarkup uses Zustand getServerSnapshot (initial state).
    const html = renderToStaticMarkup(<CenterTabBar />)
    expect(html).toContain('data-center-tab-bar')
    expect(html).toContain('data-center-tab="function-map"')
    expect(html).toContain('data-center-tab="code"')
    expect(html).toContain('data-pinned="true"')
    expect(html).not.toContain('data-center-tab-close="function-map"')
    expect(html).not.toContain('data-center-tab-close="code"')
  })

  it('closes a dynamic tab through the store and falls back via history', () => {
    useWorkbenchStore.getState().openCenterTab('sessions')
    useWorkbenchStore.getState().openCenterTab('marketplace')
    useWorkbenchStore.getState().openCenterTab('sessions')
    expect(useWorkbenchStore.getState().openCenterTabs.includes('sessions')).toBe(true)
    useWorkbenchStore.getState().closeCenterTab('sessions')
    expect(useWorkbenchStore.getState().centerTab).toBe('marketplace')
    expect(useWorkbenchStore.getState().openCenterTabs.includes('sessions')).toBe(false)
    expect(useWorkbenchStore.getState().openCenterTabs.includes('marketplace')).toBe(true)
  })

  it('keeps pinned tabs when close is requested', () => {
    useWorkbenchStore.getState().closeCenterTab('code')
    expect(useWorkbenchStore.getState().openCenterTabs).toEqual(['function-map', 'code'])
  })

  it('reorders open tabs for drag-and-drop', () => {
    useWorkbenchStore.getState().openCenterTab('settings')
    useWorkbenchStore.getState().reorderCenterTabs(2, 0)
    expect(useWorkbenchStore.getState().openCenterTabs[0]).toBe('settings')
  })
})
