import type { ArchitectureLevel, ProjectArchitecture } from '@contracts/index'

/**
 * Prefer C4 "全貌" (context) whenever that layer exists, even if an older
 * graph.json still seeds architecture.defaultLevel as "component".
 * Explicit file-owner navigation still jumps straight to code.
 */
export function resolveInitialArchitectureLevel(options: {
  availableLevels: readonly ArchitectureLevel[]
  architecture?: ProjectArchitecture | null
  selectedFileOwnerId?: string | null
}): ArchitectureLevel {
  const { availableLevels, selectedFileOwnerId } = options
  if (selectedFileOwnerId) return 'code'
  if (availableLevels.includes('context')) return 'context'
  const fallback = options.architecture?.defaultLevel
  if (fallback && availableLevels.includes(fallback)) return fallback
  return availableLevels[0] ?? 'component'
}
