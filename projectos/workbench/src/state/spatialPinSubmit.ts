import type { StencilGenerationScope } from '@contracts/ui-stencil'
import type {
  PinComposerHub,
  PinComposerHubSubagentLink,
  SpatialPin,
  SubmitSpatialPinResult,
} from '@contracts/spatial-pin'
import {
  pinComposerModeFields,
  type ComposerModeFields,
} from '../overlay/composerModeFields'

export const SPATIAL_PIN_EMPTY_PROMPT = 'empty_prompt' as const

export type SpatialPinSubmitRejectReason = typeof SPATIAL_PIN_EMPTY_PROMPT

export interface SpatialPinTransport {
  getSpatialPin(projectId: string, pinId: string): Promise<SpatialPin | null>
  upsertSpatialPin(projectId: string, pin: SpatialPin): Promise<SpatialPin>
  submitSpatialPin(
    projectId: string,
    pinId: string,
  ): Promise<SubmitSpatialPinResult>
}

export interface SpatialPinWorkbenchClient {
  getSpatialPin(projectId: string, pinId: string): Promise<SpatialPin | null>
  upsertSpatialPin(projectId: string, pin: SpatialPin): Promise<SpatialPin>
  submitSpatialPin(
    projectId: string,
    pinId: string,
  ): Promise<SubmitSpatialPinResult>
}

export interface SpatialPinOverlayBridge {
  invoke(method: string, ...args: unknown[]): Promise<unknown>
}

export interface SpatialPinSubmitInput {
  projectId: string
  pinId: string
  prompt: string
  composerFields: ComposerModeFields
  hub: PinComposerHub
  stencilBrief?: string
  generationScope?: StencilGenerationScope
  persistArrowPin: (trimmedPrompt: string) => Promise<void>
  transport: SpatialPinTransport
}

export type SpatialPinSubmitRejected = {
  ok: false
  reason: SpatialPinSubmitRejectReason
}

export type SpatialPinSubmitAccepted = {
  ok: true
  prompt: string
  result: SubmitSpatialPinResult
  composeSubagents: PinComposerHubSubagentLink[] | null
}

export type SpatialPinSubmitOutcome =
  | SpatialPinSubmitRejected
  | SpatialPinSubmitAccepted

export type SpatialPinSubmitKind =
  | 'first_principles'
  | 'agent_run'
  | 'plan'
  | 'debug'
  | 'answer'

/** Trim a spatial arrow prompt. Empty / whitespace-only prompts are rejected. */
export function trimSpatialPinPrompt(prompt: string): string {
  return prompt.trim()
}

export function isSpatialPinPromptEmpty(prompt: string): boolean {
  return trimSpatialPinPrompt(prompt).length === 0
}

export function createWorkbenchSpatialPinTransport(
  client: SpatialPinWorkbenchClient,
): SpatialPinTransport {
  return {
    getSpatialPin: (projectId, pinId) => client.getSpatialPin(projectId, pinId),
    upsertSpatialPin: (projectId, pin) =>
      client.upsertSpatialPin(projectId, pin),
    submitSpatialPin: (projectId, pinId) =>
      client.submitSpatialPin(projectId, pinId),
  }
}

export function createOverlaySpatialPinTransport(
  bridge: SpatialPinOverlayBridge,
): SpatialPinTransport {
  return {
    async getSpatialPin(projectId, pinId) {
      return (await bridge.invoke(
        'getSpatialPin',
        projectId,
        pinId,
      )) as SpatialPin | null
    },
    async upsertSpatialPin(projectId, pin) {
      return (await bridge.invoke(
        'upsertSpatialPin',
        projectId,
        pin,
      )) as SpatialPin
    },
    async submitSpatialPin(projectId, pinId) {
      return (await bridge.invoke(
        'submitSpatialPin',
        projectId,
        pinId,
      )) as SubmitSpatialPinResult
    },
  }
}

export function classifySpatialPinSubmitResult(
  result: SubmitSpatialPinResult,
): SpatialPinSubmitKind {
  if (result.firstPrinciplesSessionId) return 'first_principles'
  if (result.runId) return 'agent_run'
  if (result.planId) return 'plan'
  if (result.debugSessionId) return 'debug'
  return 'answer'
}

/**
 * Shared spatial-arrow submit used by Workbench canvas and desktop Overlay.
 * Rejects empty prompts, then persist → composer upsert → submit through the
 * adapter transport. Phase 1 does not edit screenshot pixels.
 */
export async function submitSpatialArrowPrompt(
  input: SpatialPinSubmitInput,
): Promise<SpatialPinSubmitOutcome> {
  const trimmed = trimSpatialPinPrompt(input.prompt)
  if (!trimmed) {
    return { ok: false, reason: SPATIAL_PIN_EMPTY_PROMPT }
  }

  await input.persistArrowPin(trimmed)

  const pin = await input.transport.getSpatialPin(input.projectId, input.pinId)
  const stencilBrief = input.stencilBrief?.trim()
  if (pin) {
    await input.transport.upsertSpatialPin(input.projectId, {
      ...pin,
      composer: {
        ...pin.composer,
        ...pinComposerModeFields(input.composerFields),
        prompt: trimmed,
        ...(stencilBrief && input.generationScope
          ? {
              stencilBrief,
              generationScope: input.generationScope,
            }
          : {}),
        hub: input.hub,
      },
    })
  }

  const result = await input.transport.submitSpatialPin(
    input.projectId,
    input.pinId,
  )
  return {
    ok: true,
    prompt: trimmed,
    result,
    composeSubagents: result.pin?.links?.composeSubagents ?? null,
  }
}
