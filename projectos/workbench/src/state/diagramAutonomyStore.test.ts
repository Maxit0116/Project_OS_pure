import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

function stubStorage(initial: Record<string, string> = {}) {
  const data = new Map(Object.entries(initial))
  vi.stubGlobal('localStorage', {
    getItem: (key: string) => data.get(key) ?? null,
    setItem: (key: string, value: string) => void data.set(key, value),
    removeItem: (key: string) => void data.delete(key),
  })
  return data
}

async function freshStore() {
  vi.resetModules()
  return import('./diagramAutonomyStore')
}

describe('diagram autonomy preference', () => {
  beforeEach(() => stubStorage())
  afterEach(() => vi.unstubAllGlobals())

  it('is on, generating in the background, until the person changes it', async () => {
    const { useDiagramAutonomyStore, selectDiagramsEnabled } = await freshStore()
    expect(useDiagramAutonomyStore.getState().mode).toBe('auto')
    expect(selectDiagramsEnabled(useDiagramAutonomyStore.getState())).toBe(true)
  })

  it('treats unreadable storage and junk values as the default, not as off', async () => {
    stubStorage({ projectos_diagram_autonomy: 'banana' })
    expect((await freshStore()).useDiagramAutonomyStore.getState().mode).toBe('auto')

    vi.stubGlobal('localStorage', {
      getItem: () => {
        throw new Error('blocked')
      },
      setItem: () => {
        throw new Error('blocked')
      },
    })
    const { useDiagramAutonomyStore } = await freshStore()
    expect(useDiagramAutonomyStore.getState().mode).toBe('auto')
    expect(() => useDiagramAutonomyStore.getState().setEnabled(false)).not.toThrow()
    expect(useDiagramAutonomyStore.getState().mode).toBe('off')
  })

  it('remembers off across a restart', async () => {
    const first = await freshStore()
    first.useDiagramAutonomyStore.getState().setEnabled(false)
    const second = await freshStore()
    expect(second.useDiagramAutonomyStore.getState().mode).toBe('off')
    expect(second.selectDiagramsEnabled(second.useDiagramAutonomyStore.getState())).toBe(false)
  })

  it('switching back on restores the mode the person had chosen, not just the default', async () => {
    const { useDiagramAutonomyStore } = await freshStore()
    useDiagramAutonomyStore.getState().setMode('suggest')
    useDiagramAutonomyStore.getState().setEnabled(false)
    expect(useDiagramAutonomyStore.getState().mode).toBe('off')

    useDiagramAutonomyStore.getState().setEnabled(true)
    expect(useDiagramAutonomyStore.getState().mode).toBe('suggest')

    // ...and that survives a restart while the feature is off.
    useDiagramAutonomyStore.getState().setEnabled(false)
    const restarted = await freshStore()
    expect(restarted.useDiagramAutonomyStore.getState().mode).toBe('off')
    restarted.useDiagramAutonomyStore.getState().setEnabled(true)
    expect(restarted.useDiagramAutonomyStore.getState().mode).toBe('suggest')
  })

  it('picking a mode while off does not silently switch the feature on', async () => {
    const { useDiagramAutonomyStore } = await freshStore()
    useDiagramAutonomyStore.getState().setEnabled(false)
    expect(useDiagramAutonomyStore.getState().mode).toBe('off')
    expect(useDiagramAutonomyStore.getState().lastActiveMode).toBe('auto')
  })
})
