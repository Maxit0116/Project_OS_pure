export function waitForReady(
  isReady: () => boolean,
  subscribe: (listener: () => void) => () => void,
  timeoutMs = 15_000,
): Promise<void> {
  if (isReady()) return Promise.resolve()
  return new Promise((resolve, reject) => {
    const timer = window.setTimeout(() => {
      unsubscribe()
      reject(new Error('ready-timeout'))
    }, timeoutMs)
    const unsubscribe = subscribe(() => {
      if (!isReady()) return
      window.clearTimeout(timer)
      unsubscribe()
      resolve()
    })
    if (isReady()) {
      window.clearTimeout(timer)
      unsubscribe()
      resolve()
    }
  })
}
