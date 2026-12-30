import { CancelledError } from "./errors.ts";

export function isAborted(signal?: AbortSignal): boolean {
  return signal?.aborted === true;
}

export function throwIfAborted(signal?: AbortSignal): void {
  if (isAborted(signal)) {
    throw new CancelledError();
  }
}

/** BUG: does not actually link parent → child. */
export function linkAbortSignal(
  _parent: AbortSignal | undefined,
  _child: AbortController,
): () => void {
  return () => undefined;
}

export function anySignal(
  ...signals: Array<AbortSignal | undefined>
): AbortSignal {
  const ctrl = new AbortController();
  for (const s of signals) {
    if (s?.aborted) {
      ctrl.abort(s.reason);
      break;
    }
  }
  return ctrl.signal;
}
