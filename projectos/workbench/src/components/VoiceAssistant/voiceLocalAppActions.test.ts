import { describe, expect, it } from 'vitest'

import {
  isDisallowedLocalComputerUseIntent,
  matchVoiceLocalAppAction,
  sanitizeLocalAppName,
  STUBBED_VOICE_CAPABILITIES_PHASE2,
} from './voiceLocalAppActions'

describe('voiceLocalAppActions', () => {
  it('matches curated local apps', () => {
    expect(matchVoiceLocalAppAction('please open Safari')?.appName).toBe('Safari')
    expect(matchVoiceLocalAppAction('打开计算器')?.appName).toBe('Calculator')
    expect(matchVoiceLocalAppAction('launch google chrome')?.bundleId).toBe(
      'com.google.Chrome',
    )
  })

  it('matches generic open <app> phrases with sanitized names', () => {
    const hit = matchVoiceLocalAppAction('open Notion please')
    expect(hit?.appName).toBe('Notion')
    expect(hit?.id).toBe('open_local_app')
  })

  it('does not claim DevTool-shaped leftovers as local apps', () => {
    expect(matchVoiceLocalAppAction('open settings')).toBeNull()
    expect(matchVoiceLocalAppAction('open terminal')).toBeNull()
  })

  it('rejects disallowed messaging / purchase / oauth intents', () => {
    expect(isDisallowedLocalComputerUseIntent('send a message to Alice')).toBe(true)
    expect(isDisallowedLocalComputerUseIntent('buy something on Amazon')).toBe(true)
    expect(isDisallowedLocalComputerUseIntent('sign in to Google')).toBe(true)
    expect(matchVoiceLocalAppAction('send a Slack message')).toBeNull()
  })

  it('sanitizes unsafe app names', () => {
    expect(sanitizeLocalAppName('Safari')).toBe('Safari')
    expect(sanitizeLocalAppName('bad; rm -rf')).toBeNull()
    expect(sanitizeLocalAppName('')).toBeNull()
  })

  it('keeps messaging/purchase/oauth capabilities refused after DeskDive', () => {
    expect(STUBBED_VOICE_CAPABILITIES_PHASE2).not.toContain('desktop_window_control')
    expect(STUBBED_VOICE_CAPABILITIES_PHASE2).toContain('send_external_messages')
    expect(STUBBED_VOICE_CAPABILITIES_PHASE2).toContain('purchases')
  })
})
