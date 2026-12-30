import type {
  PromptContextSnapshot,
  PromptTargetId,
  SurfaceRouteDecision,
} from '@contracts/main-prompt'
import { routeMainPrompt } from '../../../../../services/main-prompt-routing'
import { targetForSurface } from '../../../state/mainPromptSurfaceRegistry'
import { useMainPromptStore } from '../../../state/mainPromptStore'
import { useWorkbenchStore } from '../../../state/workbenchStore'
import { recordMainPromptRouteEvent } from '../mainPromptRoutingLog'
import { captureMainPromptReturnPoint } from './captureReturnPoint'
import { fillPromptTarget } from './fillPromptTarget'
import { openPromptTarget, waitUntilPromptTargetReady } from './openPromptTarget'
import { submitMainPromptToCurrentSurface } from './submitCurrentSurface'
import { targetCanSubmit, targetNeedsConfirm } from './targetCapabilities'

export interface MainPromptDispatchResult {
  ok: boolean
  error?: string
  filled?: boolean
  stayed?: boolean
}

function currentTargetOf(snapshot: PromptContextSnapshot): PromptTargetId {
  return useMainPromptStore.getState().presentation?.targetId ?? targetForSurface(snapshot.surfaceId)
}

export async function previewMainPromptRoute(
  text: string,
  snapshot: PromptContextSnapshot,
): Promise<SurfaceRouteDecision> {
  const lockedTarget = useMainPromptStore.getState().lockedTarget
  return routeMainPrompt({
    text,
    currentTarget: currentTargetOf(snapshot),
    currentSurface: snapshot.surfaceId,
    lockedTarget,
    refs: snapshot.refs.map((ref) => ({ id: ref.id, kind: ref.kind, label: ref.label })),
  })
}

export async function requestMainPromptSend(
  text: string,
  snapshot: PromptContextSnapshot,
): Promise<MainPromptDispatchResult> {
  const store = useMainPromptStore.getState()
  if (store.routePhase === 'awaiting_confirm' && store.confirmedDecision) {
    return confirmMainPromptRoute()
  }
  if (
    store.submitStatus === 'submitting' ||
    store.routePhase === 'routing' ||
    store.routePhase === 'opening_target' ||
    store.routePhase === 'waiting_ready'
  ) {
    return { ok: false, error: 'busy' }
  }

  const trimmed = text.trim()
  if (!trimmed) return { ok: false, error: 'empty' }
  if (!snapshot.projectId) return { ok: false, error: 'no-project' }

  const requestId = `mp-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`
  const inputVersion = store.inputVersion
  store.beginRoute(requestId)
  try {
    const decision = await previewMainPromptRoute(trimmed, snapshot)
    const latest = useMainPromptStore.getState()
    if (latest.requestId !== requestId || latest.inputVersion !== inputVersion) {
      return { ok: false, error: 'cancelled' }
    }
    if (latest.snapshot?.projectId !== snapshot.projectId) {
      latest.cancelRoute()
      return { ok: false, error: 'cancelled' }
    }

    latest.setPreviewDecision(decision)
    if (decision.disposition === 'choose' || decision.disposition === 'clarify') {
      latest.setRoutePhase('awaiting_choice')
      latest.setSubmitStatus('idle')
      return { ok: true, stayed: true }
    }

    const currentTarget = currentTargetOf(snapshot)
    if (targetNeedsConfirm(currentTarget, decision.target, decision.navigateOnly)) {
      latest.setConfirmedDecision(decision)
      latest.setRoutePhase('awaiting_confirm')
      latest.setSubmitStatus('idle')
      return { ok: true, stayed: true }
    }

    return executeDecision(trimmed, snapshot, decision, requestId)
  } catch (error) {
    useMainPromptStore.getState().setSubmitStatus(
      'failed',
      error instanceof Error ? error.message : String(error),
    )
    recordMainPromptRouteEvent({
      from: snapshot.surfaceId,
      to: currentTargetOf(snapshot),
      disposition: 'failed',
      corrected: false,
      failed: true,
    })
    return { ok: false, error: error instanceof Error ? error.message : String(error) }
  }
}

export async function confirmMainPromptRoute(): Promise<MainPromptDispatchResult> {
  const store = useMainPromptStore.getState()
  const snapshot = store.snapshot
  const decision = store.confirmedDecision ?? store.previewDecision
  if (!snapshot || !decision) return { ok: false, error: 'empty' }
  const requestId = store.requestId ?? `mp-${Date.now()}`
  return executeDecision(store.text, snapshot, decision, requestId)
}

export function chooseMainPromptTarget(target: PromptTargetId): void {
  const store = useMainPromptStore.getState()
  const snapshot = store.snapshot
  if (!snapshot) return
  const current = store.previewDecision
  const decision: SurfaceRouteDecision = {
    target,
    action: current?.action ?? 'stay',
    navigateOnly: current?.navigateOnly ?? false,
    confidence: 'high',
    disposition: 'auto',
    alternatives: current?.alternatives ?? [],
    missing: [],
    carryRefIds: snapshot.refs.map((ref) => ref.id),
    reason: 'user choice',
  }
  store.setLockedTarget(target)
  store.setPreviewDecision(decision)
  store.setConfirmedDecision(decision)
  const currentTarget = currentTargetOf(snapshot)
  if (targetNeedsConfirm(currentTarget, target, decision.navigateOnly)) {
    store.setRoutePhase('awaiting_confirm')
  } else {
    store.setRoutePhase('composing')
  }
  recordMainPromptRouteEvent({
    from: snapshot.surfaceId,
    to: target,
    disposition: 'choose',
    corrected: current?.target !== target,
    failed: false,
  })
}

async function executeDecision(
  text: string,
  snapshot: PromptContextSnapshot,
  decision: SurfaceRouteDecision,
  requestId: string,
): Promise<MainPromptDispatchResult> {
  const store = useMainPromptStore.getState()
  const currentTarget = currentTargetOf(snapshot)
  const projectId = snapshot.projectId
  if (!projectId) return { ok: false, error: 'no-project' }

  if (useWorkbenchStore.getState().project?.projectId !== projectId) {
    store.cancelRoute()
    return { ok: false, error: 'cancelled' }
  }

  const leaving = targetNeedsConfirm(currentTarget, decision.target, decision.navigateOnly)
  if (leaving) {
    store.setReturnPoint(captureMainPromptReturnPoint(snapshot))
    store.setRoutePhase('opening_target')
    store.setSubmitStatus('submitting')
    await openPromptTarget(decision.target, snapshot, text)
    if (useMainPromptStore.getState().requestId !== requestId) {
      return { ok: false, error: 'cancelled' }
    }
    store.setRoutePhase('waiting_ready')
    try {
      await waitUntilPromptTargetReady(decision.target, projectId)
    } catch {
      if (decision.target === 'reminder' || decision.target === 'diagram' || decision.target === 'loops') {
        store.setSubmitStatus('failed', 'busy')
        return { ok: false, error: 'busy' }
      }
    }
    if (useWorkbenchStore.getState().project?.projectId !== projectId) {
      store.cancelRoute()
      return { ok: false, error: 'cancelled' }
    }
  }

  if (decision.navigateOnly) {
    recordMainPromptRouteEvent({
      from: snapshot.surfaceId,
      to: decision.target,
      disposition: 'navigate',
      corrected: false,
      failed: false,
    })
    store.finishRoute()
    store.close({ saveDraft: false })
    return { ok: true }
  }

  if (!leaving) {
    store.setSubmitStatus('submitting')
    const result = await submitMainPromptToCurrentSurface(text, snapshot)
    if (!result.ok) {
      store.setSubmitStatus('failed', result.error ?? 'send-failed')
      recordMainPromptRouteEvent({
        from: snapshot.surfaceId,
        to: currentTarget,
        disposition: 'stay',
        corrected: false,
        failed: true,
      })
      return result
    }
    store.finishRoute()
    recordMainPromptRouteEvent({
      from: snapshot.surfaceId,
      to: currentTarget,
      disposition: 'stay',
      corrected: false,
      failed: false,
    })
    return result
  }

  if (targetCanSubmit(decision.target)) {
    store.setRoutePhase('submitting')
    const targetSnapshot: PromptContextSnapshot = {
      ...snapshot,
      surfaceId:
        decision.target === 'function-map'
          ? 'function-map'
          : decision.target === 'diagram'
            ? 'diagram'
            : decision.target === 'reminder'
              ? 'reminder'
              : 'chat',
    }
    const previousPresentation = useMainPromptStore.getState().presentation
    if (previousPresentation) {
      useMainPromptStore.setState({
        presentation: {
          ...previousPresentation,
          targetId: decision.target,
          surfaceId: targetSnapshot.surfaceId,
          capability:
            decision.target === 'reminder'
              ? 'reminder-authoring'
              : decision.target === 'diagram'
                ? 'diagram-generate'
                : decision.target === 'function-map'
                  ? 'node-prompt'
                  : 'chat',
        },
      })
    }
    const result = await submitMainPromptToCurrentSurface(text, targetSnapshot)
    if (!result.ok) {
      store.setSubmitStatus('failed', result.error ?? 'send-failed')
      recordMainPromptRouteEvent({
        from: snapshot.surfaceId,
        to: decision.target,
        disposition: 'submit',
        corrected: false,
        failed: true,
      })
      return result
    }
    store.finishRoute()
    recordMainPromptRouteEvent({
      from: snapshot.surfaceId,
      to: decision.target,
      disposition: 'submit',
      corrected: false,
      failed: false,
    })
    return result
  }

  fillPromptTarget(decision.target, text)
  store.setFillNotice(decision.target)
  store.finishRoute()
  store.close({ saveDraft: false })
  recordMainPromptRouteEvent({
    from: snapshot.surfaceId,
    to: decision.target,
    disposition: 'fill',
    corrected: false,
    failed: false,
  })
  return { ok: true, filled: true }
}
