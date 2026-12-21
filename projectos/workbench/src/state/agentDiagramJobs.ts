import type { DiagramProposal, DiagramRef } from '@contracts/index'

/**
 * Runtime bookkeeping for agent diagram jobs. Pure module (no store imports) so chat
 * session hydration can use it without a circular import.
 *
 * A DiagramRef persists with the chat message, but the job that fills it lives only in
 * this process. Two situations need reconciling when a message is (re)loaded:
 *  - the job finished while another chat session was active → its final patch was stashed;
 *  - the app restarted mid-job → a `generating` ref with no live job can never complete.
 */

export type DiagramRefPatch = { [K in keyof DiagramRef]?: DiagramRef[K] | undefined }

const liveJobs = new Set<string>()
/** Final (settled) patches for refs whose message was not in memory when the job finished. */
const settledPatches = new Map<string, DiagramRefPatch>()

export function markDiagramJobStarted(refId: string): void {
  liveJobs.add(refId)
  settledPatches.delete(refId)
}

export function markDiagramJobFinished(refId: string): void {
  liveJobs.delete(refId)
}

export function isDiagramJobLive(refId: string): boolean {
  return liveJobs.has(refId)
}

export function stashSettledDiagramPatch(refId: string, patch: DiagramRefPatch): void {
  settledPatches.set(refId, { ...settledPatches.get(refId), ...patch })
}

export function applyDiagramRefPatch(ref: DiagramRef, patch: DiagramRefPatch): DiagramRef {
  const next: Record<string, unknown> = { ...ref }
  for (const [key, value] of Object.entries(patch)) {
    if (value === undefined) delete next[key]
    else next[key] = value
  }
  return next as DiagramRef
}

export const DIAGRAM_JOB_INTERRUPTED = 'interrupted'

export function reconcileDiagramRefs(refs: DiagramRef[]): DiagramRef[] {
  return refs.map((ref) => {
    const settled = settledPatches.get(ref.refId)
    if (settled && ref.status === 'generating') return applyDiagramRefPatch(ref, settled)
    if (ref.status === 'generating' && !liveJobs.has(ref.refId)) {
      return applyDiagramRefPatch(ref, { status: 'failed', error: DIAGRAM_JOB_INTERRUPTED })
    }
    return ref
  })
}

/**
 * Plan / Debug results come back from the server with one-shot `diagramProposals` and without the
 * host-owned `diagramRefs`. Split the proposals off so they are dispatched once and never stored.
 */
export function splitDiagramProposals<T extends { diagramProposals?: DiagramProposal[] | undefined }>(
  value: T,
): { value: Omit<T, 'diagramProposals'>; proposals: DiagramProposal[] } {
  const { diagramProposals, ...rest } = value
  return { value: rest, proposals: diagramProposals ?? [] }
}

/** A server copy of a plan / session has no refs; keep the ones the host already attached. */
export function keepDiagramRefs<T extends { diagramRefs?: DiagramRef[] | undefined }>(
  previous: { diagramRefs?: DiagramRef[] | undefined } | null | undefined,
  next: T,
): T {
  if (next.diagramRefs?.length || !previous?.diagramRefs?.length) return next
  return { ...next, diagramRefs: previous.diagramRefs }
}

/** Test hook. */
export function resetAgentDiagramJobsForTests(): void {
  liveJobs.clear()
  settledPatches.clear()
}
