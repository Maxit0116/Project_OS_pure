import { describe, expect, it } from 'vitest'

import {
  STUBBED_VOICE_CAPABILITIES,
  WIRED_VOICE_DEVTOOL_ACTIONS,
  matchVoiceDevToolAction,
} from './voiceAgentActions'

describe('voiceAgentActions', () => {
  it('matches open settings intents', () => {
    expect(matchVoiceDevToolAction('please open settings')?.id).toBe('open_settings')
    expect(matchVoiceDevToolAction('打开设置')?.id).toBe('open_settings')
  })

  it('matches function map and terminal', () => {
    expect(matchVoiceDevToolAction('show function map')?.id).toBe('open_function_map')
    expect(matchVoiceDevToolAction('toggle terminal')?.id).toBe('toggle_terminal')
  })

  it('returns null for unrelated chat', () => {
    expect(matchVoiceDevToolAction('what is a graph?')).toBeNull()
  })

  it('lists wired DevTool actions and keeps messaging/purchase/oauth refused', () => {
    expect(WIRED_VOICE_DEVTOOL_ACTIONS.has('open_settings')).toBe(true)
    expect(STUBBED_VOICE_CAPABILITIES).not.toContain('other_app_computer_use')
    expect(STUBBED_VOICE_CAPABILITIES).not.toContain('desktop_window_control')
    expect(STUBBED_VOICE_CAPABILITIES).toContain('send_external_messages')
    expect(STUBBED_VOICE_CAPABILITIES).toContain('purchases')
    expect(STUBBED_VOICE_CAPABILITIES).toContain('oauth_account_connect')
  })
})
