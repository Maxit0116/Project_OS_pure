import type { StructureScanProgress } from '@contracts/index'

/** Progress card is interactive chrome for in-flight scans + failed dismissible state. */
export function shouldShowStructureScanCard(
  progress: StructureScanProgress | null | undefined,
): boolean {
  if (!progress) return false
  return progress.status === 'running' || progress.status === 'failed'
}

/**
 * Late snapshots must not resurrect a scan the UI already cleared/completed.
 * A brand-new scanId always applies; matching cleared ids are ignored.
 */
export function shouldApplyStructureScanSnapshot(
  snapshot: Pick<StructureScanProgress, 'scanId' | 'status'>,
  clearedScanIds: ReadonlySet<string>,
): boolean {
  if (clearedScanIds.has(snapshot.scanId)) return false
  return (
    snapshot.status === 'running' ||
    snapshot.status === 'failed' ||
    snapshot.status === 'success'
  )
}

/** Success snapshots hydrate the graph then hide — never park on a sticky success card. */
export function shouldHydrateCompletedScanSnapshot(
  snapshot: Pick<StructureScanProgress, 'status'>,
): boolean {
  return snapshot.status === 'success'
}
