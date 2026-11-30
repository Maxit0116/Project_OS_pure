/**
 * Tests for voice assistant store state management around wake-word spotter:
 *   - confirm-gate: actions require computerUseAllowed
 *   - cancel-does-nothing: pendingAction cleared, action not executed
 *   - local-app routing and refusals
 *   - spotter status transitions on overlay open/close
 */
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

function setupWithComputerUse(allow: boolean) {
  installMemoryLocalStorage()
  saveVoiceAssistantPreferences({
    ...DEFAULT_VOICE_ASSISTANT_PREFERENCES,
    computerUseAllowed: allow,
    syncToChat: false,
  })
  resetVoiceAssistantStoreForTests()
  executeVoiceDevToolAction.mockClear()
  executeVoiceLocalAppAction.mockClear()
}

afterEach(() => {
  vi.unstubAllGlobals()
  resetVoiceAssistantStoreForTests()
})

// ── Confirm-gate ──────────────────────────────────────────────────────────────

describe('confirm-gate for DevTool actions', () => {
  beforeEach(() => setupWithComputerUse(true))

  it('shows a pending action without executing until confirmed', async () => {
    await useVoiceAssistantStore.getState().submitUtterance('open settings')
    expect(executeVoiceDevToolAction).not.toHaveBeenCalled()
    expect(useVoiceAssistantStore.getState().pendingAction?.kind).toBe('devtool')

    await useVoiceAssistantStore.getState().confirmPendingAction()
    expect(executeVoiceDevToolAction).toHaveBeenCalledWith('open_settings')
    expect(useVoiceAssistantStore.getState().pendingAction).toBeNull()
  })
})

describe('confirm-gate for local-app actions', () => {
  beforeEach(() => setupWithComputerUse(true))

  it('shows a pending action without executing until confirmed', async () => {
    await useVoiceAssistantStore.getState().submitUtterance('open Safari')
    expect(executeVoiceLocalAppAction).not.toHaveBeenCalled()
    const pending = useVoiceAssistantStore.getState().pendingAction
    expect(pending?.kind).toBe('local_app')
    if (pending?.kind === 'local_app') {
      expect(pending.action.appName).toBe('Safari')
    }

    await useVoiceAssistantStore.getState().confirmPendingAction()
    expect(executeVoiceLocalAppAction).toHaveBeenCalledTimes(1)
    expect(useVoiceAssistantStore.getState().pendingAction).toBeNull()
  })
})

// ── Cancel does nothing ───────────────────────────────────────────────────────

describe('cancel-does-nothing invariant', () => {
  beforeEach(() => setupWithComputerUse(true))

  it('leaves the DevTool action unexecuted after cancel', async () => {
    await useVoiceAssistantStore.getState().submitUtterance('toggle terminal')
    useVoiceAssistantStore.getState().cancelPendingAction()
    expect(executeVoiceDevToolAction).not.toHaveBeenCalled()
    expect(useVoiceAssistantStore.getState().pendingAction).toBeNull()
    expect(useVoiceAssistantStore.getState().turns.at(-1)?.content).toMatch(/Cancelled/i)
  })

  it('leaves the local-app action unexecuted after cancel', async () => {
    await useVoiceAssistantStore.getState().submitUtterance('open Calculator')
    useVoiceAssistantStore.getState().cancelPendingAction()
    expect(executeVoiceLocalAppAction).not.toHaveBeenCalled()
    expect(useVoiceAssistantStore.getState().pendingAction).toBeNull()
    expect(useVoiceAssistantStore.getState().turns.at(-1)?.content).toMatch(/Cancelled/i)
  })
})

// ── computerUseAllowed = false gate ──────────────────────────────────────────

describe('computer-use disabled gate', () => {
  beforeEach(() => setupWithComputerUse(false))

  it('blocks DevTool actions and shows the enable-in-settings message', async () => {
    await useVoiceAssistantStore.getState().submitUtterance('open settings')
    expect(executeVoiceDevToolAction).not.toHaveBeenCalled()
    expect(useVoiceAssistantStore.getState().pendingAction).toBeNull()
    expect(useVoiceAssistantStore.getState().turns.at(-1)?.content).toMatch(
      /Allow computer use/i,
    )
  })

  it('blocks local-app actions and shows the enable-in-settings message', async () => {
    await useVoiceAssistantStore.getState().submitUtterance('open Safari')
    expect(executeVoiceLocalAppAction).not.toHaveBeenCalled()
    expect(useVoiceAssistantStore.getState().pendingAction).toBeNull()
    expect(useVoiceAssistantStore.getState().turns.at(-1)?.content).toMatch(
      /Allow computer use/i,
    )
  })
})

// ── Disallowed intent refusals ────────────────────────────────────────────────

describe('disallowed computer-use intents', () => {
  beforeEach(() => setupWithComputerUse(true))

  it('refuses send/message intent without queuing any action', async () => {
    await useVoiceAssistantStore.getState().submitUtterance('send a message to Alice')
    expect(useVoiceAssistantStore.getState().pendingAction).toBeNull()
    expect(executeVoiceLocalAppAction).not.toHaveBeenCalled()
    expect(useVoiceAssistantStore.getState().turns.at(-1)?.content).toMatch(
      /will not send messages/i,
    )
  })

  it('refuses purchase intent without queuing any action', async () => {
    await useVoiceAssistantStore.getState().submitUtterance('buy a coffee on Amazon')
    expect(useVoiceAssistantStore.getState().pendingAction).toBeNull()
    expect(executeVoiceLocalAppAction).not.toHaveBeenCalled()
  })
})

// ── Spotter status transitions ────────────────────────────────────────────────

describe('overlay open/close status transitions', () => {
  beforeEach(() => {
    installMemoryLocalStorage()
    saveVoiceAssistantPreferences({
      ...DEFAULT_VOICE_ASSISTANT_PREFERENCES,
      alwaysOnListening: true,
      computerUseAllowed: true,
      syncToChat: false,
    })
    resetVoiceAssistantStoreForTests()
  })

  it('transitions to conversation status when overlay opens', () => {
    useVoiceAssistantStore.getState().invokeOverlay('shortcut')
    expect(useVoiceAssistantStore.getState().listeningStatus).toBe('conversation')
    expect(useVoiceAssistantStore.getState().overlayOpen).toBe(true)
  })

  it('transitions back to listening when overlay closes with alwaysOn', () => {
    useVoiceAssistantStore.getState().invokeOverlay('shortcut')
    useVoiceAssistantStore.getState().closeOverlay()
    expect(useVoiceAssistantStore.getState().overlayOpen).toBe(false)
    expect(useVoiceAssistantStore.getState().listeningStatus).toBe('listening')
  })

  it('setWakeSpotterActive round-trips correctly', () => {
    useVoiceAssistantStore.getState().setWakeSpotterActive(true)
    expect(useVoiceAssistantStore.getState().wakeSpotterActive).toBe(true)
    useVoiceAssistantStore.getState().setWakeSpotterActive(false)
    expect(useVoiceAssistantStore.getState().wakeSpotterActive).toBe(false)
  })
})
