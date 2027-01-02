import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  holdAndResetInstantNotificationTimers,
  resumeInstantNotificationTimersAfterStorage,
  resumeInstantNotificationTimersAfterSwipe,
  selectGroupActive,
  selectNotificationStacks,
  useNotificationCenterStore,
} from './notificationCenterStore'

describe('notificationCenterStore', () => {
  beforeEach(() => {
    try {
      localStorage?.clear?.()
    } catch {
      /* vitest node env may lack localStorage */
    }
    resumeInstantNotificationTimersAfterStorage()
    resumeInstantNotificationTimersAfterSwipe()
    useNotificationCenterStore.setState({
      items: [],
      expandedGroups: {},
      storageCenterOpen: false,
    })
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  it('keeps active notifications and archives on dismiss', () => {
    const id = useNotificationCenterStore.getState().pushNotification({
      kind: 'agent_diff',
      title: 'Ready',
      body: 'Review diff',
      destination: 'diff',
      runIds: ['run-1'],
    })
    expect(selectGroupActive(useNotificationCenterStore.getState().items, 'diff')).toHaveLength(1)

    useNotificationCenterStore.getState().archiveNotification(id)
    expect(selectGroupActive(useNotificationCenterStore.getState().items, 'diff')).toHaveLength(0)
    expect(
      useNotificationCenterStore.getState().items.filter((item) => item.status === 'archived'),
    ).toHaveLength(1)
  })

  it('puts different kinds into separate stacks with newest on top', () => {
    useNotificationCenterStore.getState().pushNotification({
      kind: 'agent_ask',
      title: 'Ask 1',
      body: 'older',
      destination: 'ask',
    })
    useNotificationCenterStore.getState().pushNotification({
      kind: 'reminder',
      title: 'Reminder',
      body: 'due',
      destination: 'reminder',
    })
    useNotificationCenterStore.getState().pushNotification({
      kind: 'agent_ask',
      title: 'Ask 2',
      body: 'newer',
      destination: 'ask',
    })

    const stacks = selectNotificationStacks(useNotificationCenterStore.getState().items)
    expect(stacks.map((stack) => stack.group)).toEqual(['ask', 'reminder'])
    expect(stacks[0]?.active.map((item) => item.title)).toEqual(['Ask 2', 'Ask 1'])
  })

  it('deletes an entire typed stack', () => {
    useNotificationCenterStore.getState().pushNotification({
      kind: 'decision',
      title: 'A',
      body: 'one',
      destination: 'decisions',
    })
    useNotificationCenterStore.getState().pushNotification({
      kind: 'decision',
      title: 'B',
      body: 'two',
      destination: 'decisions',
    })
    useNotificationCenterStore.getState().removeGroup('decision', 'all')
    expect(selectGroupActive(useNotificationCenterStore.getState().items, 'decision')).toHaveLength(
      0,
    )
  })

  it('removes ephemeral notifications instead of shelving them', () => {
    const id = useNotificationCenterStore.getState().pushNotification({
      kind: 'first_principles_suggest',
      title: 'First Principles',
      body: 'Suggest',
      ephemeral: true,
      visionText: '我想加一个助手',
    })
    expect(selectGroupActive(useNotificationCenterStore.getState().items, 'ask')).toHaveLength(1)

    useNotificationCenterStore.getState().archiveNotification(id)
    expect(useNotificationCenterStore.getState().items).toHaveLength(0)
  })

  it('replaces a prior active first-principles suggest', () => {
    useNotificationCenterStore.getState().pushNotification({
      kind: 'first_principles_suggest',
      title: 'First Principles',
      body: 'old',
      ephemeral: true,
      visionText: 'old vision',
    })
    useNotificationCenterStore.getState().pushNotification({
      kind: 'first_principles_suggest',
      title: 'First Principles',
      body: 'new',
      ephemeral: true,
      visionText: 'new vision',
    })
    const active = selectGroupActive(useNotificationCenterStore.getState().items, 'ask')
    expect(active).toHaveLength(1)
    expect(active[0]?.body).toBe('new')
    expect(active[0]?.visionText).toBe('new vision')
  })

  it('classifies on push and toggles starred', () => {
    const id = useNotificationCenterStore.getState().pushNotification({
      kind: 'decision',
      title: 'Pick',
      body: 'A or B',
      destination: 'decisions',
    })
    const item = useNotificationCenterStore.getState().items.find((row) => row.id === id)
    expect(item?.actionRequired).toBe(true)
    expect(item?.valueDensity).toBe(3)
    expect(item?.starred).toBeFalsy()

    useNotificationCenterStore.getState().toggleStarred(id)
    expect(useNotificationCenterStore.getState().items.find((row) => row.id === id)?.starred).toBe(
      true,
    )
  })

  it('pauses and resumes ephemeral auto-dismiss while hovered', () => {
    vi.useFakeTimers()
    const id = useNotificationCenterStore.getState().pushNotification({
      kind: 'first_principles_suggest',
      title: 'First Principles',
      body: 'Suggest',
      ephemeral: true,
      autoDismissMs: 1000,
      visionText: 'vision',
    })
    expect(selectGroupActive(useNotificationCenterStore.getState().items, 'ask')).toHaveLength(1)

    vi.advanceTimersByTime(600)
    useNotificationCenterStore.getState().pauseAutoDismiss(id)
    vi.advanceTimersByTime(800)
    expect(selectGroupActive(useNotificationCenterStore.getState().items, 'ask')).toHaveLength(1)

    useNotificationCenterStore.getState().resumeAutoDismiss(id)
    vi.advanceTimersByTime(399)
    expect(selectGroupActive(useNotificationCenterStore.getState().items, 'ask')).toHaveLength(1)
    vi.advanceTimersByTime(2)
    expect(useNotificationCenterStore.getState().items).toHaveLength(0)
  })

  it('resets every instant linger after a swipe, then restarts after idle', () => {
    vi.useFakeTimers()
    const id = useNotificationCenterStore.getState().pushNotification({
      kind: 'agent_diff',
      title: 'Diff ready',
      body: 'Review',
      destination: 'diff',
      runIds: ['run-1'],
    })
    vi.advanceTimersByTime(5_000)
    holdAndResetInstantNotificationTimers()
    vi.advanceTimersByTime(8_000)
    expect(selectGroupActive(useNotificationCenterStore.getState().items, 'diff')).toHaveLength(1)

    resumeInstantNotificationTimersAfterSwipe()
    vi.advanceTimersByTime(7_999)
    expect(selectGroupActive(useNotificationCenterStore.getState().items, 'diff')).toHaveLength(1)
    vi.advanceTimersByTime(2)
    expect(
      useNotificationCenterStore.getState().items.find((item) => item.id === id)?.status,
    ).toBe('archived')
  })

  it('auto-shelves durable instant banners into storage after linger', () => {
    vi.useFakeTimers()
    const id = useNotificationCenterStore.getState().pushNotification({
      kind: 'agent_diff',
      title: 'Diff ready',
      body: 'Review',
      destination: 'diff',
      runIds: ['run-1'],
    })
    expect(selectGroupActive(useNotificationCenterStore.getState().items, 'diff')).toHaveLength(1)

    vi.advanceTimersByTime(8_000)
    expect(selectGroupActive(useNotificationCenterStore.getState().items, 'diff')).toHaveLength(0)
    const shelved = useNotificationCenterStore
      .getState()
      .items.find((item) => item.id === id && item.status === 'archived')
    expect(shelved).toBeTruthy()
  })

  it('toggles the storage center open state', () => {
    expect(useNotificationCenterStore.getState().storageCenterOpen).toBe(false)
    useNotificationCenterStore.getState().toggleStorageCenter()
    expect(useNotificationCenterStore.getState().storageCenterOpen).toBe(true)
    useNotificationCenterStore.getState().setStorageCenterOpen(false)
    expect(useNotificationCenterStore.getState().storageCenterOpen).toBe(false)
  })

  it('holds auto-shelve linger while Notification Center is open', () => {
    vi.useFakeTimers()
    const id = useNotificationCenterStore.getState().pushNotification({
      kind: 'agent_diff',
      title: 'Diff ready',
      body: 'Review',
      destination: 'diff',
      runIds: ['run-1'],
    })
    vi.advanceTimersByTime(5_000)
    useNotificationCenterStore.getState().setStorageCenterOpen(true)
    vi.advanceTimersByTime(20_000)
    expect(selectGroupActive(useNotificationCenterStore.getState().items, 'diff')).toHaveLength(1)
    expect(
      useNotificationCenterStore.getState().items.find((item) => item.id === id)?.status,
    ).toBe('active')

    useNotificationCenterStore.getState().setStorageCenterOpen(false)
    vi.advanceTimersByTime(2_999)
    expect(selectGroupActive(useNotificationCenterStore.getState().items, 'diff')).toHaveLength(1)
    vi.advanceTimersByTime(2)
    expect(
      useNotificationCenterStore.getState().items.find((item) => item.id === id)?.status,
    ).toBe('archived')
  })

  it('removes a batch of notifications and can restore them', () => {
    const first = useNotificationCenterStore.getState().pushNotification({
      kind: 'toast_info',
      title: 'Project OS',
      body: 'No saved plans in .projectos/plans/',
      archiveImmediately: true,
    })
    const second = useNotificationCenterStore.getState().pushNotification({
      kind: 'toast_info',
      title: 'Project OS',
      body: 'No saved plans in .projectos/plans/',
      archiveImmediately: true,
    })
    const removed = useNotificationCenterStore.getState().removeNotifications([first])
    expect(removed.map((item) => item.id)).toEqual([first])
    expect(useNotificationCenterStore.getState().items.some((item) => item.id === first)).toBe(
      false,
    )
    expect(useNotificationCenterStore.getState().items.some((item) => item.id === second)).toBe(
      true,
    )
    useNotificationCenterStore.getState().restoreNotifications(removed)
    expect(useNotificationCenterStore.getState().items.some((item) => item.id === first)).toBe(
      true,
    )
  })
})
