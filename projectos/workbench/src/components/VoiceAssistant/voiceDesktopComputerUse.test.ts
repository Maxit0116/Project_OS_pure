import { describe, expect, it } from 'vitest'

import { matchVoiceDesktopComputerUseAction } from './voiceDesktopComputerUse'

describe('voiceDesktopComputerUse', () => {
  it('matches GUI automation phrases', () => {
    expect(matchVoiceDesktopComputerUseAction('click the Submit button')?.id).toBe(
      'desktop_computer_use',
    )
    expect(matchVoiceDesktopComputerUseAction('帮我操作屏幕上的窗口')?.goal).toContain(
      '帮我操作',
    )
    expect(matchVoiceDesktopComputerUseAction('scroll down on my screen')?.id).toBe(
      'desktop_computer_use',
    )
  })

  it('returns null for unrelated chat', () => {
    expect(matchVoiceDesktopComputerUseAction('what is a graph?')).toBeNull()
    expect(matchVoiceDesktopComputerUseAction('explain the architecture')).toBeNull()
  })
})
