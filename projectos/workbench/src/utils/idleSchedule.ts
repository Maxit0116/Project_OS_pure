/**
 * Post-interactive idle scheduling helpers.
 * Prefer requestIdleCallback; fall back to setTimeout so Vitest/jsdom stay safe.
 */

export type IdleHandle = { cancel: () => void }

type IdleDeadlineLike = { didTimeout: boolean; timeRemaining: () => number }

type RequestIdleCallbackFn = (
  callback: (deadline: IdleDeadlineLike) => void,
  options?: { timeout?: number },
) => number

type CancelIdleCallbackFn = (handle: number) => void

function getIdleApis(): {
  request: RequestIdleCallbackFn | null
  cancel: CancelIdleCallbackFn | null
} {
  const g = globalThis as typeof globalThis & {
    requestIdleCallback?: RequestIdleCallbackFn
    cancelIdleCallback?: CancelIdleCallbackFn
  }
  return {
    request: typeof g.requestIdleCallback === 'function' ? g.requestIdleCallback : null,
    cancel: typeof g.cancelIdleCallback === 'function' ? g.cancelIdleCallback : null,
  }
}

/** Run `fn` once the browser is idle (or after `timeoutMs` fallback). */
export function scheduleIdleTask(
  fn: () => void,
  options?: { timeoutMs?: number; delayMs?: number },
): IdleHandle {
  const timeoutMs = options?.timeoutMs ?? 2_000
  const delayMs = options?.delayMs ?? 0
  const { request, cancel } = getIdleApis()
  let idleId: number | null = null
  let timeoutId: ReturnType<typeof setTimeout> | null = null
  let cancelled = false

  const run = () => {
    if (cancelled) return
    fn()
  }

  const armIdle = () => {
    if (cancelled) return
    if (request) {
      idleId = request(() => run(), { timeout: timeoutMs })
      return
    }
    timeoutId = setTimeout(run, Math.max(delayMs, 32))
  }

  if (delayMs > 0) {
    timeoutId = setTimeout(() => {
      timeoutId = null
      armIdle()
    }, delayMs)
  } else {
    armIdle()
  }

  return {
    cancel: () => {
      cancelled = true
      if (idleId !== null && cancel) cancel(idleId)
      if (timeoutId !== null) clearTimeout(timeoutId)
    },
  }
}

/** Stagger several idle tasks so they never stampede first interaction. */
export function scheduleStaggeredIdleTasks(
  tasks: Array<() => void>,
  options?: { gapMs?: number; timeoutMs?: number },
): IdleHandle {
  const gapMs = options?.gapMs ?? 120
  const handles = tasks.map((task, index) =>
    scheduleIdleTask(task, {
      delayMs: index * gapMs,
      timeoutMs: options?.timeoutMs,
    }),
  )
  return {
    cancel: () => {
      for (const handle of handles) handle.cancel()
    },
  }
}
