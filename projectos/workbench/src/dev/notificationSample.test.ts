import { beforeEach, describe, expect, it } from 'vitest'
import { NOTIFICATION_DEV_SAMPLE_RUN_ID } from '../notifications/notificationCenterTypes'
import { useNotificationCenterStore } from '../state/notificationCenterStore'
import { useWorkbenchStore } from '../state/workbenchStore'
import {
  clearNotificationSamples,
  isDevNotificationSample,
  runNotificationSample,
} from './notificationSample'

describe('notificationSample (dev)', () => {
  beforeEach(() => {
    try {
      localStorage?.clear?.()
    } catch {
      /* ignore */
    }
    useNotificationCenterStore.setState({ items: [], expandedGroups: {} })
    useWorkbenchStore.setState({ toasts: [] })
  })

  it('marks sample runIds and never mirrors toast samples into center', () => {
    runNotificationSample('single_ask')
    runNotificationSample('toast_warning')

    const items = useNotificationCenterStore.getState().items
    expect(items.some((item) => isDevNotificationSample(item.runIds))).toBe(true)
    expect(items.every((item) => item.runIds.includes(NOTIFICATION_DEV_SAMPLE_RUN_ID))).toBe(true)
    expect(items.every((item) => item.destination === 'none')).toBe(true)

    // Toast warning sample uses skipNotificationCenter — no toast_* archived row.
    expect(items.some((item) => item.kind === 'toast_warning')).toBe(false)
    expect(useWorkbenchStore.getState().toasts.length).toBeGreaterThan(0)
  })

  it('clears only sample banners and toasts', () => {
    useNotificationCenterStore.getState().pushNotification({
      kind: 'agent_diff',
      title: 'Real diff',
      body: 'keep me',
      destination: 'diff',
      runIds: ['run_real'],
    })
    runNotificationSample('diff_stack')
    runNotificationSample('toast_success')

    clearNotificationSamples()

    const items = useNotificationCenterStore.getState().items
    expect(items).toHaveLength(1)
    expect(items[0]?.title).toBe('Real diff')
    expect(useWorkbenchStore.getState().toasts).toHaveLength(0)
  })
})
