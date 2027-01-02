/**
 * Soft/mutation reloads must not wait forever on remote GitHub or history.
 * These deadlines only unblock the renderer; Electron main still needs its own
 * spawn timeouts for `gh` so the process cannot beach-ball.
 */
export const GITHUB_GRAPH_REMOTE_SETTLE_MS = 8_000
export const GITHUB_GRAPH_HISTORY_SETTLE_MS = 20_000

/**
 * Resolve with `fallback` if `promise` rejects or exceeds `ms`.
 * Does not cancel the underlying work — only unblocks awaiters.
 */
export function settleWithTimeout<T>(
  promise: Promise<T>,
  ms: number,
  fallback: T,
): Promise<T> {
  return new Promise((resolve) => {
    let settled = false
    const finish = (value: T) => {
      if (settled) return
      settled = true
      resolve(value)
    }
    const timer = globalThis.setTimeout(() => finish(fallback), ms)
    promise.then(
      (value) => {
        globalThis.clearTimeout(timer)
        finish(value)
      },
      () => {
        globalThis.clearTimeout(timer)
        finish(fallback)
      },
    )
  })
}
