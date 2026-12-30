import { readFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it, vi } from 'vitest'
import {
  createDraftSpatialPin,
  emptyPinComposerHub,
  type SpatialPin,
  type SubmitSpatialPinResult,
} from '@contracts/spatial-pin'
import {
  classifySpatialPinSubmitResult,
  createOverlaySpatialPinTransport,
  createWorkbenchSpatialPinTransport,
  submitSpatialArrowPrompt,
  type SpatialPinTransport,
} from './spatialPinSubmit'

const here = path.dirname(fileURLToPath(import.meta.url))

function draftPin(): SpatialPin {
  return createDraftSpatialPin({
    id: 'pin_1',
    projectId: 'proj_1',
    location: { surface: 'screen', url: 'spatial://screen/main' },
  })
}

function submitResult(
  pin: SpatialPin,
  extra: Partial<SubmitSpatialPinResult> = {},
): SubmitSpatialPinResult {
  return {
    pin,
    chatSessionId: 'chat_1',
    ...extra,
  }
}

function mockTransport(pin: SpatialPin): SpatialPinTransport {
  return {
    getSpatialPin: vi.fn(async () => pin),
    upsertSpatialPin: vi.fn(async (_projectId, next) => next),
    submitSpatialPin: vi.fn(async () => submitResult(pin)),
  }
}

describe('submitSpatialArrowPrompt', () => {
  it('rejects empty and whitespace prompts without calling transport', async () => {
    const pin = draftPin()
    const transport = mockTransport(pin)
    const persistArrowPin = vi.fn(async () => undefined)

    await expect(
      submitSpatialArrowPrompt({
        projectId: 'proj_1',
        pinId: 'pin_1',
        prompt: '   ',
        composerFields: { mode: 'ask' },
        hub: emptyPinComposerHub(),
        persistArrowPin,
        transport,
      }),
    ).resolves.toEqual({ ok: false, reason: 'empty_prompt' })

    expect(persistArrowPin).not.toHaveBeenCalled()
    expect(transport.getSpatialPin).not.toHaveBeenCalled()
    expect(transport.upsertSpatialPin).not.toHaveBeenCalled()
    expect(transport.submitSpatialPin).not.toHaveBeenCalled()
  })

  it('persists, upserts composer, and submits a non-empty prompt', async () => {
    const pin = draftPin()
    const transport = mockTransport(pin)
    const persistArrowPin = vi.fn(async () => undefined)

    const outcome = await submitSpatialArrowPrompt({
      projectId: 'proj_1',
      pinId: 'pin_1',
      prompt: '  What is this button?  ',
      composerFields: { mode: 'ask', askSubMode: 'chat' },
      hub: emptyPinComposerHub(),
      persistArrowPin,
      transport,
    })

    expect(outcome.ok).toBe(true)
    if (!outcome.ok) return
    expect(outcome.prompt).toBe('What is this button?')
    expect(persistArrowPin).toHaveBeenCalledWith('What is this button?')
    expect(transport.getSpatialPin).toHaveBeenCalledWith('proj_1', 'pin_1')
    expect(transport.upsertSpatialPin).toHaveBeenCalledTimes(1)
    const upserted = vi.mocked(transport.upsertSpatialPin).mock.calls[0]?.[1]
    expect(upserted?.composer.prompt).toBe('What is this button?')
    expect(upserted?.composer.mode).toBe('ask')
    expect(transport.submitSpatialPin).toHaveBeenCalledWith('proj_1', 'pin_1')
  })

  it('runs workbench and overlay adapters through the same helper path', async () => {
    const pin = draftPin()
    const result = submitResult(pin, { runId: 'run_1' })

    const client = {
      getSpatialPin: vi.fn(async () => pin),
      upsertSpatialPin: vi.fn(async (_projectId: string, next: SpatialPin) => next),
      submitSpatialPin: vi.fn(async () => result),
    }
    const invoke = vi.fn(async (method: string, ...args: unknown[]) => {
      if (method === 'getSpatialPin') return pin
      if (method === 'upsertSpatialPin') return args[1]
      if (method === 'submitSpatialPin') return result
      throw new Error(`unexpected method ${method}`)
    })

    const persistWorkbench = vi.fn(async () => undefined)
    const persistOverlay = vi.fn(async () => undefined)

    const shared = {
      projectId: 'proj_1',
      pinId: 'pin_1',
      prompt: 'Change the label',
      composerFields: { mode: 'change' as const },
      hub: emptyPinComposerHub(),
    }

    const workbenchOutcome = await submitSpatialArrowPrompt({
      ...shared,
      persistArrowPin: persistWorkbench,
      transport: createWorkbenchSpatialPinTransport(client),
    })
    const overlayOutcome = await submitSpatialArrowPrompt({
      ...shared,
      persistArrowPin: persistOverlay,
      transport: createOverlaySpatialPinTransport({ invoke }),
    })

    expect(workbenchOutcome).toEqual(overlayOutcome)
    expect(persistWorkbench).toHaveBeenCalledWith('Change the label')
    expect(persistOverlay).toHaveBeenCalledWith('Change the label')
    expect(client.getSpatialPin).toHaveBeenCalledWith('proj_1', 'pin_1')
    expect(invoke).toHaveBeenCalledWith('getSpatialPin', 'proj_1', 'pin_1')
    expect(client.submitSpatialPin).toHaveBeenCalledWith('proj_1', 'pin_1')
    expect(invoke).toHaveBeenCalledWith('submitSpatialPin', 'proj_1', 'pin_1')
    expect(client.upsertSpatialPin).toHaveBeenCalledTimes(1)
    expect(
      invoke.mock.calls.filter((call) => call[0] === 'upsertSpatialPin'),
    ).toHaveLength(1)
  })

  it('classifies Ask / Plan / Change / Debug / First Principles results', () => {
    const pin = draftPin()
    expect(
      classifySpatialPinSubmitResult(
        submitResult(pin, { firstPrinciplesSessionId: 'fp_1' }),
      ),
    ).toBe('first_principles')
    expect(
      classifySpatialPinSubmitResult(submitResult(pin, { runId: 'run_1' })),
    ).toBe('agent_run')
    expect(
      classifySpatialPinSubmitResult(submitResult(pin, { planId: 'plan_1' })),
    ).toBe('plan')
    expect(
      classifySpatialPinSubmitResult(
        submitResult(pin, { debugSessionId: 'dbg_1' }),
      ),
    ).toBe('debug')
    expect(classifySpatialPinSubmitResult(submitResult(pin))).toBe('answer')
  })

  it('is imported by both SpatialCaptureCanvas and OverlayApp', () => {
    const canvas = readFileSync(
      path.resolve(
        here,
        '../components/SpatialCaptures/SpatialCaptureCanvas.tsx',
      ),
      'utf8',
    )
    const overlay = readFileSync(
      path.resolve(here, '../overlay/OverlayApp.tsx'),
      'utf8',
    )
    expect(canvas).toContain("from '../../state/spatialPinSubmit'")
    expect(overlay).toContain("from '../state/spatialPinSubmit'")
    expect(canvas).toContain('submitSpatialArrowPrompt')
    expect(overlay).toContain('submitSpatialArrowPrompt')
    expect(canvas).not.toContain('client.submitSpatialPin')
    expect(overlay).not.toContain("'submitSpatialPin'")
  })
})
