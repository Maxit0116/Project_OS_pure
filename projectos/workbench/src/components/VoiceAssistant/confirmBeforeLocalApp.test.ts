import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const executeVoiceDevToolAction = vi.fn(async () => ({ ok: true as const }))
const executeVoiceLocalAppAction = vi.fn(async () => ({
  ok: true as const,
  detail: 'Opened Safari.',
}))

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

describe('confirm-before-local-app-actions', () => {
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

  it('does not open a local app until the user confirms', async () => {
    const store = useVoiceAssistantStore.getState()
    await store.submitUtterance('open Safari')
    expect(executeVoiceLocalAppAction).not.toHaveBeenCalled()
    const pending = useVoiceAssistantStore.getState().pendingAction
    expect(pending?.kind).toBe('local_app')
    if (pending?.kind === 'local_app') {
      expect(pending.action.appName).toBe('Safari')
    }

    await store.confirmPendingAction()
    expect(executeVoiceLocalAppAction).toHaveBeenCalledTimes(1)
    expect(executeVoiceDevToolAction).not.toHaveBeenCalled()
    expect(useVoiceAssistantStore.getState().pendingAction).toBeNull()
  })

  it('cancel leaves the local-app action unexecuted', async () => {
    const store = useVoiceAssistantStore.getState()
    await store.submitUtterance('open Calculator')
    store.cancelPendingAction()
    expect(executeVoiceLocalAppAction).not.toHaveBeenCalled()
    expect(useVoiceAssistantStore.getState().pendingAction).toBeNull()
    expect(useVoiceAssistantStore.getState().turns.at(-1)?.content).toMatch(/Cancelled/i)
  })

  it('refuses messaging / purchase intents without queuing computer use', async () => {
    const store = useVoiceAssistantStore.getState()
    await store.submitUtterance('send a message to Alice')
    expect(useVoiceAssistantStore.getState().pendingAction).toBeNull()
    expect(executeVoiceLocalAppAction).not.toHaveBeenCalled()
    expect(useVoiceAssistantStore.getState().turns.at(-1)?.content).toMatch(
      /will not send messages/i,
    )
  })
})
