import { useEffect, useRef } from 'react'
import {
  buildReminderDigest,
  currentLocalDateKey,
  shouldSendReminderDigest,
} from '../../../services/reminder-graph/digest.js'
import {
  loadReminderDigestLocalDate,
  saveReminderDigestLocalDate,
} from '../preferences/reminderDigest'
import { useReminderGraphStore } from '../state/reminderGraphStore'
import { useWorkbenchStore } from '../state/workbenchStore'

/** How often to re-check whether today's digest should fire. */
const DIGEST_POLL_MS = 60 * 60 * 1000
/** Scan clock-due reminders without waiting for the hourly digest. */
const DUE_POLL_MS = 30 * 1000

/**
 * Once per local calendar day (on project ready + hourly poll):
 * refresh bindings via sync, then emit a digest notification if there is
 * actionable Reminder Graph work.
 */
export function useReminderDigestScheduler(options?: { idleDeferMs?: number }) {
  const idleDeferMs = options?.idleDeferMs ?? 0
  const phase = useWorkbenchStore((s) => s.phase)
  const projectId = useWorkbenchStore((s) => s.project?.projectId ?? null)
  const notifyReminderEvents = useWorkbenchStore((s) => s.notifyReminderEvents)
  const syncNow = useReminderGraphStore((s) => s.syncNow)
  const scanDueReminders = useReminderGraphStore((s) => s.scanDueReminders)
  const windowFocused = useWorkbenchStore((s) => s.windowFocused)
  const runningRef = useRef(false)

  useEffect(() => {
    if (phase !== 'ready' || !projectId) return undefined

    const run = async () => {
      if (runningRef.current) return
      const last = loadReminderDigestLocalDate(projectId)
      if (!shouldSendReminderDigest({ lastDigestLocalDate: last })) return

      runningRef.current = true
      try {
        await syncNow({ silent: true })
        const document = useReminderGraphStore.getState().document
        const digest = buildReminderDigest(document ?? undefined)
        if (digest.events.length > 0) {
          notifyReminderEvents(digest.events, {
            focusedItemId: useReminderGraphStore.getState().selectedId,
            silent: true,
          })
        }
        saveReminderDigestLocalDate(projectId, currentLocalDateKey())
      } finally {
        runningRef.current = false
      }
    }

    let idleHandle: { cancel: () => void } | null = null
    let intervalId: number | null = null
    let cancelled = false
    const arm = () => {
      if (cancelled) return
      void run()
      intervalId = window.setInterval(() => {
        void run()
      }, DIGEST_POLL_MS)
    }
    if (idleDeferMs > 0) {
      void import('../utils/idleSchedule').then(({ scheduleIdleTask }) => {
        if (cancelled) return
        idleHandle = scheduleIdleTask(arm, { delayMs: idleDeferMs, timeoutMs: idleDeferMs + 1_500 })
      })
    } else {
      arm()
    }
    return () => {
      cancelled = true
      idleHandle?.cancel()
      if (intervalId !== null) window.clearInterval(intervalId)
    }
  }, [phase, projectId, notifyReminderEvents, syncNow, idleDeferMs])

  useEffect(() => {
    if (phase !== 'ready' || !projectId) return undefined
    let idleHandle: { cancel: () => void } | null = null
    let intervalId: number | null = null
    let cancelled = false
    const arm = () => {
      if (cancelled) return
      void scanDueReminders()
      intervalId = window.setInterval(() => {
        void scanDueReminders()
      }, DUE_POLL_MS)
    }
    if (idleDeferMs > 0) {
      void import('../utils/idleSchedule').then(({ scheduleIdleTask }) => {
        if (cancelled) return
        idleHandle = scheduleIdleTask(arm, {
          delayMs: Math.max(0, idleDeferMs - 400),
          timeoutMs: idleDeferMs + 1_000,
        })
      })
    } else {
      arm()
    }
    return () => {
      cancelled = true
      idleHandle?.cancel()
      if (intervalId !== null) window.clearInterval(intervalId)
    }
  }, [phase, projectId, scanDueReminders, windowFocused, idleDeferMs])
}
