import { beforeEach, describe, expect, it, vi } from 'vitest'

const setSettingsOpen = vi.fn()
const setLeftPanelOpen = vi.fn()
const setCenterTab = vi.fn()
const togglePanel = vi.fn()
const setSessionGraphOpen = vi.fn()
const setBrowserOverlayOpen = vi.fn()
const createSession = vi.fn(async () => 'chat_1')
const dispatchCommandPalette = vi.fn()
const openLocalApp = vi.fn(async () => ({ ok: true as const, method: 'open_bundle' }))

vi.mock('../../state/workbenchStore', () => ({
  useWorkbenchStore: {
    getState: () => ({
      centerTab: 'function-map',
      leftPanelOpen: false,
      rightPanelOpen: false,
      setSettingsOpen,
      setLeftPanelOpen,
      setRightPanelOpen: vi.fn(),
      setCenterTab,
    }),
  },
}))

vi.mock('../../state/bottomDockStore', () => ({
  useBottomDockStore: {
    getState: () => ({ togglePanel }),
  },
}))

vi.mock('../../state/chatSessionStore', () => ({
  useChatSessionStore: {
    getState: () => ({
      setSessionGraphOpen,
      setLoopGraphOpen: vi.fn(),
      setBrowserOverlayOpen,
      createSession,
    }),
  },
}))

vi.mock('../../appMenu/commandPaletteController', () => ({
  dispatchCommandPalette,
}))

vi.mock('../../data/clientMode', () => ({
  isDesktopApp: () => true,
}))

describe('executeVoiceDevToolAction', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    vi.stubGlobal('window', {
      projectOS: {
        shell: { openLocalApp },
      },
    })
  })

  it('wires open_settings without opening AI Chat', async () => {
    const { executeVoiceDevToolAction } = await import('./executeVoiceAction')
    const result = await executeVoiceDevToolAction('open_settings')
    expect(result).toEqual({ ok: true })
    expect(setSettingsOpen).toHaveBeenCalledWith(true)
  })

  it('wires function map and command palette', async () => {
    const { executeVoiceDevToolAction } = await import('./executeVoiceAction')
    await executeVoiceDevToolAction('open_function_map')
    expect(setCenterTab).toHaveBeenCalledWith('function-map')
    await executeVoiceDevToolAction('open_command_palette')
    expect(dispatchCommandPalette).toHaveBeenCalledWith('toggle')
  })

  it('wires terminal toggle and session graph', async () => {
    const { executeVoiceDevToolAction } = await import('./executeVoiceAction')
    await executeVoiceDevToolAction('toggle_terminal')
    expect(togglePanel).toHaveBeenCalled()
    await executeVoiceDevToolAction('open_session_graph')
    expect(setSessionGraphOpen).toHaveBeenCalledWith(true)
    await executeVoiceDevToolAction('open_browser')
    expect(setBrowserOverlayOpen).toHaveBeenCalledWith(true)
    expect(setCenterTab).not.toHaveBeenCalledWith('browser')
  })
})

describe('executeVoiceLocalAppAction', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    openLocalApp.mockResolvedValue({ ok: true, method: 'open_bundle' })
    vi.stubGlobal('window', {
      projectOS: {
        shell: { openLocalApp },
      },
    })
  })

  it('opens a local app via the desktop bridge', async () => {
    const { executeVoiceLocalAppAction } = await import('./executeVoiceAction')
    const result = await executeVoiceLocalAppAction({
      id: 'open_local_app',
      appName: 'Safari',
      bundleId: 'com.apple.Safari',
      labelKey: 'voiceAssistant.actions.openLocalApp',
      displayName: 'Safari',
    })
    expect(result.ok).toBe(true)
    expect(openLocalApp).toHaveBeenCalledWith({
      appName: 'Safari',
      bundleId: 'com.apple.Safari',
    })
  })

  it('reports honest failure when the OS refuses', async () => {
    openLocalApp.mockResolvedValueOnce({ ok: false, error: 'permission_denied' })
    const { executeVoiceLocalAppAction } = await import('./executeVoiceAction')
    const result = await executeVoiceLocalAppAction({
      id: 'open_local_app',
      appName: 'Safari',
      labelKey: 'voiceAssistant.actions.openLocalApp',
      displayName: 'Safari',
    })
    expect(result.ok).toBe(false)
    if (!result.ok) {
      expect(result.reason).toBe('permission_denied')
      expect(result.message).toMatch(/Accessibility|Automation/i)
    }
  })
})
