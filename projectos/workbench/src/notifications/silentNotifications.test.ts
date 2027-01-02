import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { selectMailboxView } from './notificationMailboxViews'
import { sessionReviewForNotification } from './sessionReviewNotification'

describe('silent notifications', () => {
  let data: Map<string, string>

  beforeEach(() => {
    vi.resetModules()
    vi.useFakeTimers()
    data = new Map()
    vi.stubGlobal('localStorage', {
      getItem: (key: string) => data.get(key) ?? null,
      setItem: (key: string, value: string) => void data.set(key, value),
      removeItem: (key: string) => void data.delete(key),
      clear: () => data.clear(),
    })
  })

  afterEach(() => {
    vi.useRealTimers()
    vi.unstubAllGlobals()
  })

  it('keeps silent messages unread across reloads and banner dismissal', async () => {
    const first = await import('../state/notificationCenterStore')
    const id = first.useNotificationCenterStore.getState().pushNotification({
      kind: 'reminder',
      title: 'Reminder Graph digest',
      body: '1 ready to start',
      destination: 'reminder',
      silent: true,
    })
    first.useNotificationCenterStore.getState().pushNotification({
      kind: 'agent_diff',
      title: 'Diff ready',
      body: 'Review changes',
      destination: 'diff',
    })

    first.useNotificationCenterStore.getState().archiveActive()
    vi.advanceTimersByTime(20_000)
    expect(first.useNotificationCenterStore.getState().items.find((item) => item.id === id)?.status)
      .toBe('active')

    vi.resetModules()
    const second = await import('../state/notificationCenterStore')
    const restored = second.useNotificationCenterStore.getState().items
    expect(selectMailboxView(restored, 'inbox').map((item) => item.id)).toEqual([id])

    second.useNotificationCenterStore.getState().markAllRead()
    vi.resetModules()
    const third = await import('../state/notificationCenterStore')
    expect(third.useNotificationCenterStore.getState().items.find((item) => item.id === id)?.status)
      .toBe('archived')
  })

  it('stores automatic reminder events without sending system notifications', async () => {
    const { useWorkbenchStore } = await import('../state/workbenchStore')
    const { useNotificationCenterStore } = await import('../state/notificationCenterStore')
    const showDiffReady = vi.fn().mockResolvedValue(undefined)
    vi.stubGlobal('window', { ...globalThis.window, projectOS: { notify: { showDiffReady } } })
    useWorkbenchStore.setState({ notifyOnDiffReady: true, windowFocused: false })

    useWorkbenchStore.getState().notifyReminderEvents(
      [{ kind: 'reminder_ready', itemId: 'r1', title: 'Task', body: 'Ready to start: Task' }],
      { focusedItemId: 'r1', silent: true },
    )

    expect(showDiffReady).not.toHaveBeenCalled()
    expect(useNotificationCenterStore.getState().items).toMatchObject([
      { kind: 'reminder', status: 'active', silent: true },
    ])
  })

  it('links new and legacy session notifications to their review lists', async () => {
    const { useNotificationCenterStore } = await import('../state/notificationCenterStore')
    const store = useNotificationCenterStore.getState()
    store.pushNotification({
      kind: 'toast_info',
      title: 'Cleanup',
      body: 'Review',
      sessionReview: 'sweep',
      silent: true,
      actionRequired: true,
    })
    store.pushNotification({
      kind: 'toast_info',
      title: 'Project OS',
      body: '有 1 组同功能会话可整理 — 打开清单，把散开的续作收成可读工作线。',
      archiveImmediately: true,
    })
    const items = useNotificationCenterStore.getState().items
    expect(items.map(sessionReviewForNotification).sort()).toEqual(['sweep', 'tidy'])
  })
})
