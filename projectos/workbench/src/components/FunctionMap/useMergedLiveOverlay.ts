import { useMemo } from 'react'
import type { ExecutionOverlay } from '@contracts/index'
import { mergeExecutionOverlays } from '../../../../services/live-graph/index.js'
import { useWorkbenchStore } from '../../state/workbenchStore'

/**
 * Returns the merged workspace-level ExecutionOverlay across all active/recent root runs.
 * Respects `liveGraphShowOverlay` when `respectVisibility` is true (default).
 */
export function useMergedLiveOverlay(
  respectVisibility = true,
): ExecutionOverlay | null {
  const showOverlay = useWorkbenchStore((s) => s.liveGraphShowOverlay)
  const activeOverlay = useWorkbenchStore((s) => s.executionOverlay)
  const registry = useWorkbenchStore((s) => s.liveOverlaysByRootRunId)

  return useMemo(() => {
    if (respectVisibility && !showOverlay) return null
    const list: Array<ExecutionOverlay | null> = Object.values(registry)
    if (activeOverlay) list.push(activeOverlay)
    return mergeExecutionOverlays(list)
  }, [respectVisibility, showOverlay, activeOverlay, registry])
}
