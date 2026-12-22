import type { DiagramArtifactMeta } from '@contracts/index'

/** Detect mock/sample fallback diagrams for unmistakable UI labeling. */
export function isDiagramFallbackMock(
  meta: Pick<DiagramArtifactMeta, 'isFallbackMock'> | null | undefined,
  html?: string | null,
): boolean {
  if (meta?.isFallbackMock) return true
  // Defense in depth for artifacts persisted before the structured flag existed.
  return Boolean(
    html && /Generated without a live model \(mock \/ fallback\)/i.test(html),
  )
}
