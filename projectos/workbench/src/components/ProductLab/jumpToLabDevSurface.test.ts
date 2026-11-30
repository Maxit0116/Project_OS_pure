import { describe, expect, it } from 'vitest'
import {
  buildLabJumpFailure,
  buildLabJumpSuccess,
  resolveLabDevSurfaceTarget,
} from './jumpToLabDevSurface'

describe('jumpToLabDevSurface', () => {
  it('prefers the last known host app over web preview', () => {
    const target = resolveLabDevSurfaceTarget({
      lastHostAppName: 'Simulator',
      lastHostBundleId: 'com.apple.iphonesimulator',
      hasWebPreview: true,
      previewUrl: 'http://localhost:5173',
    })
    expect(target).toEqual({
      kind: 'host_app',
      appName: 'Simulator',
      bundleId: 'com.apple.iphonesimulator',
      label: 'Simulator',
    })
  })

  it('falls back to capability hints then in-process browser', () => {
    expect(
      resolveLabDevSurfaceTarget({
        capabilityNeeds: ['ios-simulator'],
      }).appName,
    ).toBe('Simulator')

    expect(
      resolveLabDevSurfaceTarget({
        hasWebPreview: true,
        previewUrl: 'http://127.0.0.1:3000',
      }),
    ).toMatchObject({ kind: 'in_process_browser' })

    expect(resolveLabDevSurfaceTarget({}).kind).toBe('none')
  })

  it('reports switchedSpace only when an external host was activated', () => {
    const host = resolveLabDevSurfaceTarget({ lastHostAppName: 'Xcode' })
    const activated = buildLabJumpSuccess({
      target: host,
      activatedExternal: true,
    })
    expect(activated.ok).toBe(true)
    if (activated.ok) {
      expect(activated.switchedSpace).toBe(true)
      expect(activated.method).toBe('activate_host_app')
    }

    const browser = resolveLabDevSurfaceTarget({ hasWebPreview: true })
    const focused = buildLabJumpSuccess({
      target: browser,
      activatedExternal: false,
    })
    expect(focused.ok).toBe(true)
    if (focused.ok) {
      expect(focused.switchedSpace).toBe(false)
      expect(focused.method).toBe('focus_in_process_browser')
    }
  })

  it('never fakes success on failure paths', () => {
    const target = resolveLabDevSurfaceTarget({})
    const failure = buildLabJumpFailure(
      target,
      'no_target',
      'No in-development surface is known for this Lab session.',
    )
    expect(failure.ok).toBe(false)
    expect(failure.switchedSpace).toBe(false)
    expect(failure.method).toBe('none')
  })
})
