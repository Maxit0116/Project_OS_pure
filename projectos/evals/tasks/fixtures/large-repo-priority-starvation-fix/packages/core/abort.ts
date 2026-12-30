import { CancelledError } from "./errors.ts";

/** True when the signal has already aborted. */
export function isAborted(signal?: AbortSignal): boolean {
  return signal?.aborted === true;
}

/** Throw CancelledError when aborted. */
export function throwIfAborted(signal?: AbortSignal): void {
  if (isAborted(signal)) {
    throw new CancelledError();
  }
}

/**
 * Link parent abort → child controller.abort().
 * Returns a dispose function that removes the listener.
 */
export function linkAbortSignal(
  parent: AbortSignal | undefined,
  child: AbortController,
): () => void {
  if (!parent) return () => undefined;
  if (parent.aborted) {
    child.abort(parent.reason);
    return () => undefined;
  }
  const onAbort = (): void => {
    child.abort(parent.reason);
  };
  parent.addEventListener("abort", onAbort, { once: true });
  return () => parent.removeEventListener("abort", onAbort);
}

/** Combine multiple signals into one that aborts when any source aborts. */
export function anySignal(
  ...signals: Array<AbortSignal | undefined>
): AbortSignal {
  const ctrl = new AbortController();
  const disposers: Array<() => void> = [];
  for (const s of signals) {
    if (!s) continue;
    disposers.push(linkAbortSignal(s, ctrl));
  }
  if (ctrl.signal.aborted) {
    for (const d of disposers) d();
  }
  return ctrl.signal;
}
