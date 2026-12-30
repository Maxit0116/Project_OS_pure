/**
 * Global swipe-interaction coordinator for instant banners + toasts.
 * Any left/right swipe resets every still-visible auto-shelve countdown,
 * then waits for a short idle before restarting those countdowns.
 */

import { NOTIFICATION_SWIPE_IDLE_RESUME_MS } from './notificationCenterTypes'

type InteractionHooks = {
  resetAndHold: () => void
  resumeAll: () => void
}

const hooks = new Set<InteractionHooks>()
let idleTimer: ReturnType<typeof setTimeout> | null = null
let holdCount = 0

export function registerNotificationSwipeInteraction(next: InteractionHooks): () => void {
  hooks.add(next)
  return () => {
    hooks.delete(next)
  }
}

function applyHold() {
  for (const hook of hooks) hook.resetAndHold()
}

function applyResume() {
  for (const hook of hooks) hook.resumeAll()
}

function scheduleIdleResume() {
  if (idleTimer) clearTimeout(idleTimer)
  idleTimer = setTimeout(() => {
    idleTimer = null
    if (holdCount > 0) return
    applyResume()
  }, NOTIFICATION_SWIPE_IDLE_RESUME_MS)
}

/** Call when a swipe/drag starts or continues on any notification surface. */
export function noteNotificationSwipeStart() {
  holdCount += 1
  if (idleTimer) {
    clearTimeout(idleTimer)
    idleTimer = null
  }
  applyHold()
}

/** Call when the swipe/drag ends — even if it did not dismiss. */
export function noteNotificationSwipeEnd() {
  holdCount = Math.max(0, holdCount - 1)
  applyHold()
  scheduleIdleResume()
}

/** Test helper — drop pending idle resume. */
export function resetNotificationSwipeInteractionForTests() {
  if (idleTimer) clearTimeout(idleTimer)
  idleTimer = null
  holdCount = 0
}
