import { describe, expect, it, vi } from 'vitest'
import {
  resolveLeftPanelPresence,
  UNMOUNTED_PANEL_PRESENCE,
  type PanelPresence,
} from './usePanelPresence'

describe('resolveLeftPanelPresence', () => {
  it('hard-cuts to fully unmounted presence when the tab has no outer left rail', () => {
    const exiting: PanelPresence = {
      mounted: true,
      phase: 'exit',
      onAnimationEnd: vi.fn(),
    }
    expect(resolveLeftPanelPresence(false, exiting)).toBe(UNMOUNTED_PANEL_PRESENCE)
    expect(resolveLeftPanelPresence(false, exiting).mounted).toBe(false)
    expect(resolveLeftPanelPresence(false, exiting).phase).toBe('idle')
  })

  it('preserves preference presence (including exit animation) when the rail is available', () => {
    const open: PanelPresence = {
      mounted: true,
      phase: 'idle',
      onAnimationEnd: vi.fn(),
    }
    expect(resolveLeftPanelPresence(true, open)).toBe(open)
  })
})
