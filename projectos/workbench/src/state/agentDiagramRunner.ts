import type { DebugSession, DiagramProposal, DiagramRef, ImplementationPlan } from '@contracts/index'
import { DiagramVisualTypeHintSchema } from '@contracts/index'
import { getStoreMessage } from '../i18n/storeMessages'
import {
  applyDiagramRefPatch,
  isDiagramJobLive,
  markDiagramJobFinished,
  markDiagramJobStarted,
  stashSettledDiagramPatch,
  type DiagramRefPatch,
} from './agentDiagramJobs'
import { useChatSessionStore } from './chatSessionStore'
import { useDiagramAutonomyStore } from './diagramAutonomyStore'
import { useDiagramGraphStore } from './diagramGraphStore'
import { useWorkbenchStore } from './workbenchStore'

/**
 * Agent-initiated diagrams, host side.
 *
 * The agent only *decides* (create_diagram tool → `diagramProposals` on the Ask answer).
 * Here the workbench turns each proposal into a DiagramRef on the assistant message and —
 * depending on the autonomy setting — generates it in the background. Generation never
 * blocks the answer, never opens the Diagram overlay, and never touches the manual
 * composer state (`busy`, `composerDraft`) of Diagram Graph.
 */

const MAX_ERROR_CHARS = 500

export function newDiagramRefId(): string {
  return `dref_${globalThis.crypto.randomUUID().replaceAll('-', '').slice(0, 16)}`
}

export function diagramRefFromProposal(
  proposal: DiagramProposal,
  status: DiagramRef['status'],
): DiagramRef {
  return {
    refId: newDiagramRefId(),
    status,
    kind: proposal.kind,
    title: proposal.title,
    visualType: proposal.visualType,
    reason: proposal.reason,
    prompt: proposal.prompt,
    createdAt: new Date().toISOString(),
  }
}

/** Ref for a diagram the person asked for explicitly (already generated). */
export function readyDiagramRef(input: {
  diagramId: string
  title: string
  visualType: string
  prompt: string
}): DiagramRef {
  return {
    refId: newDiagramRefId(),
    status: 'ready',
    kind: 'explain',
    title: input.title,
    visualType: input.visualType,
    reason: '',
    prompt: input.prompt.slice(0, 8_000),
    diagramId: input.diagramId,
    createdAt: new Date().toISOString(),
  }
}

/** Where a DiagramRef lives. Ask refs hang on their reply; Plan and Debug have no reply, so they live on the plan / session. */
export type DiagramHost =
  | { kind: 'message'; messageId: string }
  | { kind: 'plan'; planId: string }
  | { kind: 'debug'; sessionId: string }

interface FoundRef {
  host: DiagramHost
  ref: DiagramRef
  /** What the diagram must stay consistent with (the answer, the plan, the analysis). */
  context: string
}

export function planContextText(plan: ImplementationPlan): string {
  return [
    `Objective: ${plan.objective}`,
    ...plan.steps.map((step, index) => `${index + 1}. ${step.description}`),
    plan.rationale ? `Rationale: ${plan.rationale}` : '',
  ]
    .filter(Boolean)
    .join('\n')
}

export function debugContextText(session: DebugSession): string {
  const chosen = session.hypotheses.find((item) => item.id === session.chosenRootCauseId)
  return [
    `Bug: ${session.bugDescription}`,
    chosen ? `Root cause: ${chosen.summary}` : '',
    session.proposedFix ? `Proposed fix: ${session.proposedFix.summary}` : '',
    ...session.hypotheses.map((item) => `Hypothesis ${item.id}: ${item.summary}`),
  ]
    .filter(Boolean)
    .join('\n')
}

function findRef(refId: string): FoundRef | null {
  const state = useWorkbenchStore.getState()
  for (const message of state.messages) {
    const ref = message.diagramRefs?.find((item) => item.refId === refId)
    if (ref) {
      return { host: { kind: 'message', messageId: message.id }, ref, context: message.content }
    }
  }
  const plan = state.pendingPlan
  const planRef = plan?.diagramRefs?.find((item) => item.refId === refId)
  if (plan && planRef) {
    return { host: { kind: 'plan', planId: plan.id }, ref: planRef, context: planContextText(plan) }
  }
  const session = state.debugSession
  const debugRef = session?.diagramRefs?.find((item) => item.refId === refId)
  if (session && debugRef) {
    return {
      host: { kind: 'debug', sessionId: session.sessionId },
      ref: debugRef,
      context: debugContextText(session),
    }
  }
  return null
}

function patchRefList(
  refs: DiagramRef[] | undefined,
  refId: string,
  patch: DiagramRefPatch,
): DiagramRef[] | undefined {
  return refs?.map((ref) => (ref.refId === refId ? applyDiagramRefPatch(ref, patch) : ref))
}

/**
 * Update a ref wherever it lives. When its host is not in memory (another chat session is
 * active) the settled result is stashed and applied when that session is hydrated again.
 */
export function patchDiagramRef(refId: string, patch: DiagramRefPatch): void {
  const found = findRef(refId)
  if (!found) {
    if (patch.status === 'ready' || patch.status === 'failed') {
      stashSettledDiagramPatch(refId, patch)
    }
    return
  }
  const { host } = found
  if (host.kind === 'message') {
    useWorkbenchStore.setState((state) => ({
      messages: state.messages.map((message) =>
        message.id === host.messageId
          ? { ...message, diagramRefs: patchRefList(message.diagramRefs, refId, patch) }
          : message,
      ),
    }))
  } else if (host.kind === 'plan') {
    useWorkbenchStore.setState((state) =>
      state.pendingPlan?.id === host.planId
        ? { pendingPlan: { ...state.pendingPlan, ...withRefs(patchRefList(state.pendingPlan.diagramRefs, refId, patch)) } }
        : {},
    )
  } else {
    useWorkbenchStore.setState((state) =>
      state.debugSession?.sessionId === host.sessionId
        ? { debugSession: { ...state.debugSession, ...withRefs(patchRefList(state.debugSession.diagramRefs, refId, patch)) } }
        : {},
    )
  }
  useChatSessionStore.getState().schedulePersist()
}

/** exactOptionalPropertyTypes: only set `diagramRefs` when there is a list. */
function withRefs(refs: DiagramRef[] | undefined): { diagramRefs?: DiagramRef[] } {
  return refs ? { diagramRefs: refs } : {}
}

/**
 * Attach refs to their host and persist. A reply accumulates refs; a plan / debug session
 * replaces them (a new plan or analysis makes the earlier diagrams stale).
 */
export function attachDiagramRefs(host: DiagramHost, refs: DiagramRef[]): void {
  if (refs.length === 0) return
  if (host.kind === 'message') {
    useWorkbenchStore.setState((state) => ({
      messages: state.messages.map((message) =>
        message.id === host.messageId
          ? { ...message, diagramRefs: [...(message.diagramRefs ?? []), ...refs] }
          : message,
      ),
    }))
  } else if (host.kind === 'plan') {
    useWorkbenchStore.setState((state) =>
      state.pendingPlan?.id === host.planId
        ? { pendingPlan: { ...state.pendingPlan, diagramRefs: refs } }
        : {},
    )
  } else {
    useWorkbenchStore.setState((state) =>
      state.debugSession?.sessionId === host.sessionId
        ? { debugSession: { ...state.debugSession, diagramRefs: refs } }
        : {},
    )
  }
  useChatSessionStore.getState().schedulePersist()
}

function hintFor(visualType: string): DiagramProposal['visualType'] {
  const parsed = DiagramVisualTypeHintSchema.safeParse(visualType)
  return parsed.success && parsed.data !== 'ui-wireframe' ? parsed.data : 'auto'
}

function errorText(error: unknown): string {
  const text = error instanceof Error ? error.message : String(error)
  return text.slice(0, MAX_ERROR_CHARS)
}

// Diagram generation is several model calls; run agent jobs one at a time.
let queue: Promise<void> = Promise.resolve()

interface DiagramJobSnapshot {
  ref: DiagramRef
  host: DiagramHost
  context: string
  sessionId: string | null
}

/** Generate (or retry) the diagram behind a ref. Safe to call for suggested / failed refs. */
export function generateDiagramForRef(refId: string): Promise<void> {
  const found = findRef(refId)
  if (!found) return Promise.resolve()
  if (isDiagramJobLive(refId) || found.ref.status === 'ready') return Promise.resolve()
  // Capture everything the job needs now: the person may switch chat sessions before it runs.
  const snapshot: DiagramJobSnapshot = {
    ref: found.ref,
    host: found.host,
    context: found.context,
    sessionId: useChatSessionStore.getState().activeSessionId,
  }
  // Flip to generating immediately so the card / timeline react before the queue turn.
  markDiagramJobStarted(refId)
  patchDiagramRef(refId, { status: 'generating', error: undefined })
  const run = queue.then(() => runDiagramJob(snapshot))
  queue = run.catch(() => undefined)
  return run
}

async function runDiagramJob(job: DiagramJobSnapshot): Promise<void> {
  const { ref, host } = job
  const refId = ref.refId
  try {
    const { client, project } = useWorkbenchStore.getState()
    if (!client || !project) {
      patchDiagramRef(refId, { status: 'failed', error: 'No active project' })
      return
    }
    const startedProjectId = project.projectId
    const contextNotes = [
      `Project: ${project.displayName || project.projectId}`,
      `Diagram purpose: ${ref.kind}${ref.reason ? ` — ${ref.reason}` : ''}`,
      'The diagram must be consistent with the material below; do not contradict or invent components beyond it.',
      `${host.kind === 'message' ? 'Assistant answer' : host.kind === 'plan' ? 'Implementation plan' : 'Debug analysis'}:\n${job.context.trim().slice(0, 3_000)}`,
    ].join('\n\n')
    try {
      const artifact = await client.generateDiagram(startedProjectId, {
        prompt: ref.prompt,
        diagramTypeHint: hintFor(ref.visualType),
        sourceSessionId: job.sessionId,
        contextNotes,
        origin: {
          trigger: 'agent',
          ...(host.kind === 'message' ? { messageId: host.messageId } : {}),
          refId,
          ...(ref.reason ? { reason: ref.reason } : {}),
        },
      })
      if (useWorkbenchStore.getState().project?.projectId === startedProjectId) {
        useDiagramGraphStore.getState().registerArtifact(artifact)
      }
      patchDiagramRef(refId, {
        status: 'ready',
        diagramId: artifact.id,
        visualType: artifact.visualType,
        error: undefined,
      })
      const state = useWorkbenchStore.getState()
      state.pushToast({
        type: 'info',
        message: getStoreMessage(state.locale, 'chat.diagramRef.readyToast', { title: ref.title }),
        autoDismiss: 6000,
        action: {
          label: getStoreMessage(state.locale, 'chat.diagramRef.open'),
          onClick: () => {
            void import('./diagramNavigation').then(({ openDiagramById }) => {
              void openDiagramById(artifact.id, { from: 'chat' })
            })
          },
        },
      })
    } catch (error) {
      patchDiagramRef(refId, { status: 'failed', error: errorText(error) })
    }
  } finally {
    markDiagramJobFinished(refId)
  }
}

/**
 * Entry point for an agent's diagram proposals, whichever surface produced them.
 * `auto` generates right away; `suggest` leaves them as cards for the person to confirm.
 */
export function dispatchDiagramProposals(input: {
  host: DiagramHost
  proposals: readonly DiagramProposal[]
}): DiagramRef[] {
  const mode = useDiagramAutonomyStore.getState().mode
  if (mode === 'off' || input.proposals.length === 0) return []
  const status: DiagramRef['status'] = mode === 'auto' ? 'generating' : 'suggested'
  const refs = input.proposals.map((proposal) => diagramRefFromProposal(proposal, status))
  attachDiagramRefs(input.host, refs)
  if (mode === 'auto') {
    for (const ref of refs) void generateDiagramForRef(ref.refId)
  }
  return refs
}

/** Ask: the proposals ride on the answer message. */
export function dispatchAgentDiagramProposals(input: {
  messageId: string
  proposals: readonly DiagramProposal[]
}): DiagramRef[] {
  return dispatchDiagramProposals({
    host: { kind: 'message', messageId: input.messageId },
    proposals: input.proposals,
  })
}
