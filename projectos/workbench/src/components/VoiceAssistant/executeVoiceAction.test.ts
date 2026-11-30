import { beforeEach, describe, expect, it, vi } from 'vitest'

const setSettingsOpen = vi.fn()
const setLeftPanelOpen = vi.fn()
const setCenterTab = vi.fn()
const togglePanel = vi.fn()
const setSessionGraphOpen = vi.fn()
const createSession = vi.fn(async () => 'chat_1')
const dispatchCommandPalette = vi.fn()

vi.mock('../../state/workbenchStore', () => ({
  useWorkbenchStore: {
    getState: () => ({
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
      createSession,
    }),
  },
}))

vi.mock('../../appMenu/commandPaletteController', () => ({
  dispatchCommandPalette,
}))

describe('executeVoiceDevToolAction', () => {
  beforeEach(() => {
    vi.clearAllMocks()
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
  })
})
