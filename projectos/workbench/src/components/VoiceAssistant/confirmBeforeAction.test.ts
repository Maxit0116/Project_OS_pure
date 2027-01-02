import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const executeVoiceDevToolAction = vi.fn(async () => ({ ok: true as const }))
const executeVoiceLocalAppAction = vi.fn(async () => ({ ok: true as const }))

vi.mock('../../state/workbenchStore', () => ({
  useWorkbenchStore: {
    getState: () => ({ client: null, project: null }),
  },
}))

vi.mock('../../state/chatSessionStore', () => ({
  useChatSessionStore: {
    getState: () => ({
      createSession: vi.fn(async () => ''),
    }),
  },
}))

vi.mock('./executeVoiceAction', () => ({
  executeVoiceDevToolAction: (...args: unknown[]) => executeVoiceDevToolAction(...args),
  executeVoiceLocalAppAction: (...args: unknown[]) => executeVoiceLocalAppAction(...args),
}))

import {
  DEFAULT_VOICE_ASSISTANT_PREFERENCES,
  saveVoiceAssistantPreferences,
} from '../../preferences/voiceAssistant'
import {
  resetVoiceAssistantStoreForTests,
  useVoiceAssistantStore,
} from '../../state/voiceAssistantStore'

function installMemoryLocalStorage() {
  const store = new Map<string, string>()
  vi.stubGlobal('localStorage', {
    getItem: (key: string) => store.get(key) ?? null,
    setItem: (key: string, value: string) => {
      store.set(key, value)
    },
    removeItem: (key: string) => {
      store.delete(key)
    },
    clear: () => store.clear(),
  })
}

describe('confirm-before-DevTool-actions', () => {
  beforeEach(() => {
    installMemoryLocalStorage()
    saveVoiceAssistantPreferences({
      ...DEFAULT_VOICE_ASSISTANT_PREFERENCES,
      computerUseAllowed: true,
      syncToChat: false,
    })
    resetVoiceAssistantStoreForTests()
    executeVoiceDevToolAction.mockClear()
    executeVoiceLocalAppAction.mockClear()
  })

  afterEach(() => {
    vi.unstubAllGlobals()
    resetVoiceAssistantStoreForTests()
  })

  it('does not execute until the user confirms', async () => {
    const store = useVoiceAssistantStore.getState()
    await store.submitUtterance('open settings')
    expect(executeVoiceDevToolAction).not.toHaveBeenCalled()
    const pending = useVoiceAssistantStore.getState().pendingAction
    expect(pending?.kind).toBe('devtool')
    expect(pending?.action.id).toBe('open_settings')

    await store.confirmPendingAction()
    expect(executeVoiceDevToolAction).toHaveBeenCalledWith('open_settings')
    expect(executeVoiceLocalAppAction).not.toHaveBeenCalled()
    expect(useVoiceAssistantStore.getState().pendingAction).toBeNull()
  })

  it('cancel leaves the action unexecuted', async () => {
    const store = useVoiceAssistantStore.getState()
    await store.submitUtterance('toggle terminal')
    store.cancelPendingAction()
    expect(executeVoiceDevToolAction).not.toHaveBeenCalled()
    expect(useVoiceAssistantStore.getState().pendingAction).toBeNull()
  })
})
