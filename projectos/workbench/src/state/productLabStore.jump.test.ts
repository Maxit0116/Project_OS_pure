import { beforeEach, describe, expect, it, vi } from 'vitest'
import {
  createEmptyLabDocument,
  startLabSession,
} from '../../../services/product-lab/index'

vi.mock('../data/clientMode', () => ({
  isDesktopApp: () => true,
}))

import { useProductLabStore } from './productLabStore'

function installProjectOsBridge(overrides?: {
  activateHostApp?: () => Promise<{ ok: boolean; method?: string; error?: string }>
}) {
  const labDesktop = {
    presentRail: vi.fn(async () => ({ ok: true })),
    hideRail: vi.fn(async () => ({ ok: true })),
    activateHostApp:
      overrides?.activateHostApp ??
      vi.fn(async () => ({ ok: true, method: 'open_bundle' })),
    focusWorkbench: vi.fn(async () => ({ ok: true })),
  }
  ;(globalThis as { window?: { projectOS?: unknown } }).window = {
    projectOS: { labDesktop },
  }
  return labDesktop
}

describe('productLabStore jumpToDevSurface', () => {
  beforeEach(() => {
    useProductLabStore.getState().clear()
    installProjectOsBridge()
  })

  it('focuses in-process browser without claiming a Space switch', async () => {
    const started = startLabSession(createEmptyLabDocument(), {
      projectId: 'p1',
    })
    const document = {
      ...started.document,
      sessions: started.document.sessions.map((session) =>
        session.id === started.session.id
          ? { ...session, previewUrl: 'http://127.0.0.1:5173' }
          : session,
      ),
    }
    useProductLabStore.setState({
      document,
      launchProfile: {
        hasWebPreview: true,
        needsTerminalStart: false,
        needsIdeCapabilities: false,
        capabilityNeeds: [],
        surface: 'web',
        suggestedCommands: [],
        startHints: [],
        rationale: 'test',
      },
    })

    const spy = vi
      .spyOn(useProductLabStore.getState(), 'focusLabSurfaces')
      .mockResolvedValue(undefined)

    const outcome = await useProductLabStore.getState().jumpToDevSurface()
    expect(outcome.ok).toBe(true)
    if (outcome.ok) {
      expect(outcome.switchedSpace).toBe(false)
      expect(outcome.method).toBe('focus_in_process_browser')
    }
    expect(useProductLabStore.getState().desktopPanel.armed).toBe(true)
    expect(useProductLabStore.getState().desktopPanel.hoverOpen).toBe(true)
    expect(useProductLabStore.getState().desktopPanel.pendingAutoExpand).toBe(
      false,
    )
    spy.mockRestore()
  })

  it('activates host app and reports switchedSpace only on success', async () => {
    const started = startLabSession(createEmptyLabDocument(), {
      projectId: 'p1',
    })
    const labDesktop = installProjectOsBridge()

    useProductLabStore.setState({
      document: started.document,
      lastDevHost: {
        appName: 'Simulator',
        bundleId: 'com.apple.iphonesimulator',
      },
      launchProfile: {
        hasWebPreview: false,
        needsTerminalStart: false,
        needsIdeCapabilities: true,
        capabilityNeeds: ['ios-simulator'],
        surface: 'native',
        suggestedCommands: [],
        startHints: [],
        rationale: 'test',
      },
    })

    const outcome = await useProductLabStore.getState().jumpToDevSurface()
    expect(labDesktop.activateHostApp).toHaveBeenCalledWith({
      appName: 'Simulator',
      bundleId: 'com.apple.iphonesimulator',
    })
    expect(outcome.ok).toBe(true)
    if (outcome.ok) {
      expect(outcome.switchedSpace).toBe(true)
      expect(outcome.method).toBe('activate_host_app')
    }
    expect(useProductLabStore.getState().desktopPanel.armed).toBe(true)
    expect(useProductLabStore.getState().desktopPanel.hoverOpen).toBe(true)
  })

  it('never fakes success when activation fails', async () => {
    const started = startLabSession(createEmptyLabDocument(), {
      projectId: 'p1',
    })
    installProjectOsBridge({
      activateHostApp: async () => ({ ok: false, error: 'permission_denied' }),
    })

    useProductLabStore.setState({
      document: started.document,
      lastDevHost: { appName: 'Xcode', bundleId: 'com.apple.dt.Xcode' },
      launchProfile: {
        hasWebPreview: false,
        needsTerminalStart: false,
        needsIdeCapabilities: true,
        capabilityNeeds: ['xcode'],
        surface: 'native',
        suggestedCommands: [],
        startHints: [],
        rationale: 'test',
      },
    })

    const outcome = await useProductLabStore.getState().jumpToDevSurface()
    expect(outcome.ok).toBe(false)
    expect(outcome.switchedSpace).toBe(false)
    if (!outcome.ok) {
      expect(outcome.reason).toBe('permission_denied')
    }
    expect(useProductLabStore.getState().desktopPanel.armed).toBe(false)
  })

  it('opens and dismisses the desktop rail without ending the Lab session', () => {
    const started = startLabSession(createEmptyLabDocument(), {
      projectId: 'p1',
    })
    useProductLabStore.setState({ document: started.document })

    useProductLabStore.getState().openDesktopRail()
    expect(useProductLabStore.getState().desktopPanel.armed).toBe(true)
    expect(useProductLabStore.getState().activeSession()?.status).not.toBe(
      'ended',
    )

    useProductLabStore.getState().dismissDesktopRail()
    expect(useProductLabStore.getState().desktopPanel.armed).toBe(false)
    expect(useProductLabStore.getState().document.findings).toEqual(
      started.document.findings,
    )
    expect(useProductLabStore.getState().activeSession()?.id).toBe(
      started.session.id,
    )
  })
})
