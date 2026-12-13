import { afterEach, describe, expect, it, vi } from 'vitest'
import { NOTIFICATION_SWIPE_IDLE_RESUME_MS } from './notificationCenterTypes'
import {
  noteNotificationSwipeEnd,
  noteNotificationSwipeStart,
  registerNotificationSwipeInteraction,
  resetNotificationSwipeInteractionForTests,
} from './notificationSwipeInteraction'

describe('notificationSwipeInteraction', () => {
  afterEach(() => {
    resetNotificationSwipeInteractionForTests()
    vi.useRealTimers()
  })

  it('holds timers during swipe and resumes after idle', () => {
    vi.useFakeTimers()
    const resetAndHold = vi.fn()
    const resumeAll = vi.fn()
    const unsubscribe = registerNotificationSwipeInteraction({ resetAndHold, resumeAll })

    noteNotificationSwipeStart()
    expect(resetAndHold).toHaveBeenCalledTimes(1)
    noteNotificationSwipeEnd()
    expect(resetAndHold).toHaveBeenCalledTimes(2)
    expect(resumeAll).not.toHaveBeenCalled()

    vi.advanceTimersByTime(NOTIFICATION_SWIPE_IDLE_RESUME_MS - 1)
    expect(resumeAll).not.toHaveBeenCalled()
    vi.advanceTimersByTime(1)
    expect(resumeAll).toHaveBeenCalledTimes(1)
    unsubscribe()
  })
})
