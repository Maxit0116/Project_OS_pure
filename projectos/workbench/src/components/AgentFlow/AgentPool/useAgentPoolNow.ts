import { useEffect, useState } from 'react'
import { taskNeedsLiveClock, type AgentPoolTask } from './projectAgentPool'

/**
 * Elapsed-time cadence. Decision path is event-driven; the clock only refreshes
 * the muted elapsed label, so 1s is enough.
 */
const RAF_MIN_INTERVAL_MS = 1000
const REDUCED_MOTION_TICK_MS = 1000

function prefersReducedMotion(): boolean {
  return (
    typeof window !== 'undefined' &&
    window.matchMedia('(prefers-reduced-motion: reduce)').matches
  )
}

/**
 * Shared wall-clock for pool elapsed labels.
 * Only ticks while at least one task still has an open (running) span.
 * `paused` freezes the displayed clock (user-controlled), resuming re-syncs to wall time.
 */
export function useAgentPoolNow(tasks: AgentPoolTask[], paused = false): number {
  const needsClock = tasks.some(taskNeedsLiveClock) && !paused
  const [nowMs, setNowMs] = useState(() => Date.now())

  useEffect(() => {
    if (!needsClock) return
    setNowMs(Date.now())

    if (prefersReducedMotion()) {
      const id = window.setInterval(() => {
        setNowMs(Date.now())
      }, REDUCED_MOTION_TICK_MS)
      return () => window.clearInterval(id)
    }

    let raf = 0
    let last = 0
    const loop = (ts: number) => {
      if (ts - last >= RAF_MIN_INTERVAL_MS) {
        last = ts
        setNowMs(Date.now())
      }
      raf = window.requestAnimationFrame(loop)
    }
    raf = window.requestAnimationFrame(loop)
    return () => window.cancelAnimationFrame(raf)
  }, [needsClock])

  return nowMs
}
