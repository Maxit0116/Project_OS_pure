/** How long after workspace `ready` catch-up notices stay mailbox-only. */
export const REPO_OPEN_SILENT_WINDOW_MS = 7_000

/**
 * Provisional hold while open is in flight (before first `ready` paint).
 * Long enough to cover slow opens without leaving the window stuck forever.
 */
export const REPO_OPEN_SILENT_PROVISIONAL_MS = 60_000

/**
 * Lazy gate so notificationCenterStore can force mailbox delivery without a
 * circular import on workbenchStore. Registered once when the store boots.
 */
let repoOpenSilentCheck: ((nowMs?: number) => boolean) | null = null

export function registerRepoOpenSilentCheck(check: (nowMs?: number) => boolean): void {
  repoOpenSilentCheck = check
}

/** Central gate: true while repo-open catch-up notices must stay silent. */
export function isRepoOpenSilentWindow(nowMs = Date.now()): boolean {
  if (!repoOpenSilentCheck) return false
  return repoOpenSilentCheck(nowMs)
}

export function isWithinRepoOpenSilentWindow(
  untilMs: number,
  nowMs = Date.now(),
): boolean {
  return Number.isFinite(untilMs) && untilMs > 0 && nowMs < untilMs
}

export function provisionalRepoOpenSilentUntil(nowMs = Date.now()): number {
  return nowMs + REPO_OPEN_SILENT_PROVISIONAL_MS
}

export function readyRepoOpenSilentUntil(nowMs = Date.now()): number {
  return nowMs + REPO_OPEN_SILENT_WINDOW_MS
}
