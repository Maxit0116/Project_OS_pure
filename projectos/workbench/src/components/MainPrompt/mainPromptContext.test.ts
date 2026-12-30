import { describe, expect, it } from 'vitest'
import { mainPromptDraftKey } from '@contracts/main-prompt'
import {
  consumeMainPromptEscape,
  isLongPressSpaceEligible,
  isMainPromptComposerOpen,
  resolvePromptSurfaceId,
} from './mainPromptContext'

describe('mainPromptContext', () => {
  it('prefers the last operated visible region over the graph overlay', () => {
    expect(
      resolvePromptSurfaceId({
        blockingModal: false,
        lastSurfaceId: 'bottom-terminal',
        lastSurfaceVisible: true,
        overlaySurfaceId: 'diagram',
        centerSurfaceId: 'function-map',
        chatVisible: true,
        welcome: false,
      }),
    ).toBe('bottom-terminal')
  })

  it('prefers a visible graph overlay over the center tab', () => {
    expect(
      resolvePromptSurfaceId({
        blockingModal: false,
        lastSurfaceId: null,
        lastSurfaceVisible: false,
        overlaySurfaceId: 'diagram',
        centerSurfaceId: 'code',
        chatVisible: true,
        welcome: false,
      }),
    ).toBe('diagram')
  })

  it('does not use a hidden last surface such as an unmounted organization slot', () => {
    expect(
      resolvePromptSurfaceId({
        blockingModal: false,
        lastSurfaceId: 'organization',
        lastSurfaceVisible: false,
        overlaySurfaceId: null,
        centerSurfaceId: 'function-map',
        chatVisible: true,
        welcome: false,
      }),
    ).toBe('function-map')
  })

  it('uses the loading surface while a project is opening', () => {
    expect(
      resolvePromptSurfaceId({
        blockingModal: false,
        lastSurfaceId: null,
        lastSurfaceVisible: false,
        overlaySurfaceId: null,
        centerSurfaceId: null,
        chatVisible: true,
        welcome: false,
        loading: true,
      }),
    ).toBe('loading')
  })

  it('uses the welcome surface when no project is open', () => {
    expect(
      resolvePromptSurfaceId({
        blockingModal: false,
        lastSurfaceId: null,
        lastSurfaceVisible: false,
        overlaySurfaceId: null,
        centerSurfaceId: null,
        chatVisible: true,
        welcome: true,
      }),
    ).toBe('welcome')
  })

  it('blocks summon while a blocking modal is open', () => {
    expect(
      resolvePromptSurfaceId({
        blockingModal: true,
        lastSurfaceId: 'chat',
        lastSurfaceVisible: true,
        overlaySurfaceId: 'settings',
        centerSurfaceId: 'function-map',
        chatVisible: true,
        welcome: false,
      }),
    ).toBeNull()
  })

  it('builds isolated draft keys', () => {
    expect(
      mainPromptDraftKey({
        projectId: 'proj',
        surfaceId: 'diagram',
        primaryRefId: 'diag-1',
      }),
    ).toBe('proj:diagram:diag-1')
    expect(
      mainPromptDraftKey({
        projectId: null,
        surfaceId: 'welcome',
      }),
    ).toBe('none:welcome:_')
  })

  it('consumes Escape in menu, voice, then close order', () => {
    expect(
      consumeMainPromptEscape({ composerOpen: true, menuOpen: true, voiceActive: true }),
    ).toBe('menu')
    expect(
      consumeMainPromptEscape({ composerOpen: true, menuOpen: false, voiceActive: true }),
    ).toBe('voice')
    expect(
      consumeMainPromptEscape({ composerOpen: true, menuOpen: false, voiceActive: false }),
    ).toBe('close')
    expect(
      consumeMainPromptEscape({ composerOpen: false, menuOpen: false, voiceActive: false }),
    ).toBeNull()
  })

  it('keeps space when the composer is already open', () => {
    expect(
      isLongPressSpaceEligible({
        target: null,
        composerOpen: true,
        composing: false,
      }),
    ).toBe(false)
  })

  it('detects an open main prompt from the composer root', () => {
    const root = {
      querySelector: (selector: string) =>
        selector === '[data-main-prompt]' ? ({} as Element) : null,
    } as unknown as ParentNode
    expect(isMainPromptComposerOpen(root)).toBe(true)
    expect(
      isMainPromptComposerOpen({
        querySelector: () => null,
      } as unknown as ParentNode),
    ).toBe(false)
  })
})
