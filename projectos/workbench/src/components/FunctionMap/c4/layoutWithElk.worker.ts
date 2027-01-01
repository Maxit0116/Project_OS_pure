import type { C4Diagram } from './types'
import { runElkLayoutCore } from './elkLayoutCore'

export type ElkLayoutWorkerRequest = {
  id: number
  diagram: C4Diagram
}

export type ElkLayoutWorkerResponse =
  | { id: number; ok: true; diagram: C4Diagram }
  | { id: number; ok: false; error: string }

const workerScope = globalThis as typeof globalThis & {
  postMessage: (message: ElkLayoutWorkerResponse) => void
  addEventListener: (
    type: 'message',
    listener: (event: MessageEvent<ElkLayoutWorkerRequest>) => void,
  ) => void
}

workerScope.addEventListener('message', (event) => {
  const { id, diagram } = event.data
  void runElkLayoutCore(diagram)
    .then((laidOut) => {
      const response: ElkLayoutWorkerResponse = { id, ok: true, diagram: laidOut }
      workerScope.postMessage(response)
    })
    .catch((error: unknown) => {
      const response: ElkLayoutWorkerResponse = {
        id,
        ok: false,
        error: error instanceof Error ? error.message : String(error),
      }
      workerScope.postMessage(response)
    })
})
