import type { C4Diagram } from './types'
import { runElkLayoutCore } from './elkLayoutCore'
import type {
  ElkLayoutWorkerRequest,
  ElkLayoutWorkerResponse,
} from './layoutWithElk.worker'

let worker: Worker | null = null
let workerFailed = false
let requestId = 0
const pending = new Map<
  number,
  { resolve: (diagram: C4Diagram) => void; reject: (error: Error) => void }
>()

function terminateWorker() {
  if (worker) {
    worker.terminate()
    worker = null
  }
  for (const [, handlers] of pending) {
    handlers.reject(new Error('ELK worker terminated'))
  }
  pending.clear()
}

function getWorker(): Worker | null {
  if (workerFailed || typeof Worker === 'undefined') return null
  if (worker) return worker
  try {
    worker = new Worker(new URL('./layoutWithElk.worker.ts', import.meta.url), {
      type: 'module',
    })
    worker.addEventListener('message', (event: MessageEvent<ElkLayoutWorkerResponse>) => {
      const response = event.data
      const handlers = pending.get(response.id)
      if (!handlers) return
      pending.delete(response.id)
      if (response.ok) {
        handlers.resolve(response.diagram)
      } else {
        handlers.reject(new Error(response.error))
      }
    })
    worker.addEventListener('error', () => {
      workerFailed = true
      terminateWorker()
    })
    return worker
  } catch {
    workerFailed = true
    return null
  }
}

export async function layoutWithElkViaWorker(diagram: C4Diagram): Promise<C4Diagram> {
  const activeWorker = getWorker()
  if (!activeWorker) {
    return runElkLayoutCore(diagram)
  }
  const id = ++requestId
  const payload: ElkLayoutWorkerRequest = { id, diagram }
  return new Promise<C4Diagram>((resolve, reject) => {
    pending.set(id, { resolve, reject })
    try {
      activeWorker.postMessage(payload)
    } catch {
      pending.delete(id)
      void runElkLayoutCore(diagram).then(resolve, reject)
    }
  })
}

/** Test helper — reset worker client state between tests. */
export function resetElkLayoutWorkerClientForTests(): void {
  terminateWorker()
  workerFailed = false
  requestId = 0
}