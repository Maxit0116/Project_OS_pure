import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { ReminderTimelineDocument } from '@contracts/index'
import { collectReminderNotifyEvents } from '../notifications/reminderNotification'
import { readyRepoOpenSilentUntil } from './repoOpenSilentWindow'

describe('repo-open notification routing', () => {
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

  function overdueDocument(): ReminderTimelineDocument {
    return {
      version: 1,
      composerMode: 'ask',
      lastSyncChangelog: [],
      items: [
        {
          id: 'm1',
          kind: 'milestone',
          title: 'Ship alpha',
          phaseIndex: 0,
          manualOrder: 0,
          dependsOn: [],
          sourceRefs: [],
          supersededSources: [],
          locked: false,
          userPinned: false,
          featureIds: [],
          milestoneStatus: 'due',
          dueAt: '2020-01-01T00:00:00.000Z',
          createdAt: '2020-01-01T00:00:00.000Z',
          updatedAt: '2020-01-01T00:00:00.000Z',
        },
        {
          id: 'r1',
          kind: 'reminder',
          title: 'Follow up',
          phaseIndex: 1,
          manualOrder: 0,
          dependsOn: [],
          sourceRefs: [],
          supersededSources: [],
          locked: false,
          userPinned: false,
          featureIds: [],
          reminderStatus: 'ready',
          dueAt: '2020-01-01T00:00:00.000Z',
          createdAt: '2020-01-01T00:00:00.000Z',
          updatedAt: '2020-01-01T00:00:00.000Z',
        },
      ],
    }
  }

  it('opening a repo with pre-existing overdue items records mailbox entries without popup banners', async () => {
    const { useWorkbenchStore } = await import('./workbenchStore')
    const { useReminderGraphStore } = await import('./reminderGraphStore')
    const { useNotificationCenterStore } = await import('./notificationCenterStore')
    const { resetReminderDueNotifications } = await import('../notifications/reminderNotification')

    resetReminderDueNotifications()
    useNotificationCenterStore.setState({ items: [] })
    useWorkbenchStore.setState({
      notifyOnDiffReady: true,
      windowFocused: true,
      toasts: [],
      repoOpenSilentUntilMs: readyRepoOpenSilentUntil(),
      phase: 'ready',
      project: { projectId: 'p1', workspaceRoot: '/tmp/p1', displayName: 'P1' } as never,
      client: {
        getReminderTimeline: vi.fn(async () => overdueDocument()),
      } as never,
    })
    useReminderGraphStore.setState({ document: null, selectedId: null })

    // First baseline (before === null) must be silent even outside the window.
    await useReminderGraphStore.getState().scanDueReminders()

    expect(useWorkbenchStore.getState().toasts).toEqual([])
    const items = useNotificationCenterStore.getState().items
    expect(items.length).toBeGreaterThan(0)
    expect(items.every((item) => item.silent === true)).toBe(true)
    expect(collectReminderNotifyEvents(null, overdueDocument()).length).toBeGreaterThan(0)
  })

  it('routes structure-scan completion to mailbox during the open silent window', async () => {
    const { useWorkbenchStore } = await import('./workbenchStore')
    const { useNotificationCenterStore } = await import('./notificationCenterStore')

    useNotificationCenterStore.setState({ items: [] })
    useWorkbenchStore.setState({
      toasts: [],
      locale: 'zh',
      repoOpenSilentUntilMs: readyRepoOpenSilentUntil(),
    })

    useWorkbenchStore.getState().pushToast({
      type: 'success',
      message: '结构图已生成',
      delivery: useWorkbenchStore.getState().isRepoOpenSilentWindow() ? 'mailbox' : 'popup',
    })

    expect(useWorkbenchStore.getState().toasts).toEqual([])
    expect(useNotificationCenterStore.getState().items).toMatchObject([
      { silent: true, body: '结构图已生成' },
    ])
  })

  it('still pops up fresh events after the startup silent window ends', async () => {
    const { useWorkbenchStore } = await import('./workbenchStore')
    const { useNotificationCenterStore } = await import('./notificationCenterStore')

    useNotificationCenterStore.setState({ items: [] })
    useWorkbenchStore.setState({
      toasts: [],
      locale: 'en',
      repoOpenSilentUntilMs: Date.now() - 1,
      notifyOnDiffReady: true,
      windowFocused: true,
      centerTab: 'function-map',
    })

    expect(useWorkbenchStore.getState().isRepoOpenSilentWindow()).toBe(false)

    useWorkbenchStore.getState().pushToast({
      type: 'success',
      message: 'Fresh action done',
      delivery: 'popup',
    })
    expect(useWorkbenchStore.getState().toasts).toHaveLength(1)

    useWorkbenchStore.getState().notifyReminderEvents(
      [{ kind: 'reminder_due', itemId: 'r-new', title: 'New due', body: 'Reminder due: New due' }],
      { focusedItemId: null },
    )
    const banners = useNotificationCenterStore.getState().items.filter((item) => !item.silent)
    expect(banners.length).toBeGreaterThan(0)
  })
})
