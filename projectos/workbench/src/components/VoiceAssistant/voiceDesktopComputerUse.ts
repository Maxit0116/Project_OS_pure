/**
 * Phase-3 general desktop computer-use intents for Pure Voice (DeskDive MCP).
 * Fast paths (DevTool + open local app) stay in their own matchers and win first.
 */

const DESKTOP_CU_PATTERNS = [
  'click',
  'double click',
  'right click',
  'type ',
  'type into',
  'fill in',
  'fill out',
  'scroll',
  'drag',
  'on my screen',
  'on the screen',
  'on the desktop',
  'computer use',
  'desktop',
  'move the mouse',
  'press enter',
  'press return',
  'navigate to',
  'open the url',
  'paste',
  'screenshot',
  'observe',
  '点击',
  '双击',
  '右键',
  '输入',
  '填写',
  '滚动',
  '拖拽',
  '屏幕上',
  '桌面上',
  '帮我操作',
  '电脑操作',
  '打开网址',
  '粘贴',
] as const

export interface VoiceDesktopComputerUseAction {
  id: 'desktop_computer_use'
  goal: string
  labelKey: 'voiceAssistant.actions.desktopComputerUse'
}

/**
 * Match a general desktop GUI automation request.
 * Returns null when the utterance does not look like computer-use.
 */
export function matchVoiceDesktopComputerUseAction(
  utterance: string,
): VoiceDesktopComputerUseAction | null {
  const trimmed = utterance.trim()
  if (!trimmed) return null
  const normalized = trimmed.toLowerCase().replace(/\s+/g, ' ')
  const hit = DESKTOP_CU_PATTERNS.some((pattern) => normalized.includes(pattern))
  if (!hit) return null
  return {
    id: 'desktop_computer_use',
    goal: trimmed,
    labelKey: 'voiceAssistant.actions.desktopComputerUse',
  }
}

/** Still out of scope even with DeskDive (planner + policy refuse). */
export const STUBBED_VOICE_CAPABILITIES_AFTER_DESKDIVE = [
  'send_external_messages',
  'purchases',
  'oauth_account_connect',
] as const
