import { describe, expect, it } from 'vitest'
import {
  CHAT_MODE_VISUALS,
  CHAT_MODES,
  CYCLE_CHAT_MODES,
  cycleChatMode,
  toneClassForChatMode,
} from './chatModeVisuals'

describe('chatModeVisuals', () => {
  it('cycles Agent → DeepTalk → Debug', () => {
    expect(CYCLE_CHAT_MODES).toEqual(['change', 'deeptalk', 'debug'])
    expect(CYCLE_CHAT_MODES).not.toContain('anchored')
    expect(CYCLE_CHAT_MODES).not.toContain('ask')
    expect(CYCLE_CHAT_MODES).not.toContain('plan')
    expect(CHAT_MODES).toEqual(['change', 'deeptalk', 'debug'])

    expect(cycleChatMode('change')).toBe('deeptalk')
    expect(cycleChatMode('deeptalk')).toBe('debug')
    expect(cycleChatMode('debug')).toBe('change')
  })

  it('enters the main cycle from legacy modes at Agent', () => {
    expect(cycleChatMode('anchored')).toBe('change')
    expect(cycleChatMode('ask')).toBe('change')
    expect(cycleChatMode('plan')).toBe('change')
  })

  it('maps modes to tones', () => {
    expect(CHAT_MODE_VISUALS.change.toneClass).toBe('modeAgent')
    expect(CHAT_MODE_VISUALS.deeptalk.toneClass).toBe('modeDeepTalk')
    expect(CHAT_MODE_VISUALS.debug.toneClass).toBe('modeDebug')
    expect(toneClassForChatMode('ask')).toBe('modeAsk')
    expect(toneClassForChatMode('deeptalk')).toBe('modeDeepTalk')
    expect(toneClassForChatMode('change')).toBe('modeAgent')
    expect(toneClassForChatMode(undefined)).toBeNull()
  })
})
