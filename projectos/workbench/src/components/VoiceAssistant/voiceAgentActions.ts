/**
 * DevTool-internal capabilities for the voice agent (Phase 1).
 * Local-app computer-use lives in voiceLocalAppActions.ts (Phase 2).
 */

export type VoiceDevToolActionId =
  | 'open_settings'
  | 'open_command_palette'
  | 'toggle_left_panel'
  | 'toggle_right_panel'
  | 'toggle_terminal'
  | 'open_function_map'
  | 'open_code'
  | 'open_browser'
  | 'open_spatial_captures'
  | 'open_session_graph'
  | 'open_loop_graph'
  | 'new_chat_session'

export interface VoiceDevToolAction {
  id: VoiceDevToolActionId
  /** Stable i18n key under voiceAssistant.actions.* */
  labelKey: string
  /** English patterns used for local intent matching (lowercased). */
  patterns: string[]
}

export const VOICE_DEVTOOL_ACTIONS: readonly VoiceDevToolAction[] = [
  {
    id: 'open_settings',
    labelKey: 'voiceAssistant.actions.openSettings',
    patterns: ['open settings', 'show settings', 'settings', '打开设置', '设置'],
  },
  {
    id: 'open_command_palette',
    labelKey: 'voiceAssistant.actions.openCommandPalette',
    patterns: ['command palette', 'open palette', '命令面板'],
  },
  {
    id: 'toggle_left_panel',
    labelKey: 'voiceAssistant.actions.toggleLeftPanel',
    patterns: ['toggle left panel', 'left sidebar', 'toggle sidebar', '左侧面板'],
  },
  {
    id: 'toggle_right_panel',
    labelKey: 'voiceAssistant.actions.toggleRightPanel',
    patterns: ['toggle right panel', 'toggle chat panel', '右侧面板', '聊天面板'],
  },
  {
    id: 'toggle_terminal',
    labelKey: 'voiceAssistant.actions.toggleTerminal',
    patterns: ['toggle terminal', 'open terminal', '终端'],
  },
  {
    id: 'open_function_map',
    labelKey: 'voiceAssistant.actions.openFunctionMap',
    patterns: ['function map', 'open map', '功能图'],
  },
  {
    id: 'open_code',
    labelKey: 'voiceAssistant.actions.openCode',
    patterns: ['open code', 'show code', 'code editor', '打开代码'],
  },
  {
    id: 'open_browser',
    labelKey: 'voiceAssistant.actions.openBrowser',
    patterns: ['open browser', 'show browser', '浏览器'],
  },
  {
    id: 'open_spatial_captures',
    labelKey: 'voiceAssistant.actions.openSpatialCaptures',
    patterns: ['spatial capture', 'spatial pin', 'captures', '空间采集'],
  },
  {
    id: 'open_session_graph',
    labelKey: 'voiceAssistant.actions.openSessionGraph',
    patterns: ['session graph', '会话图'],
  },
  {
    id: 'open_loop_graph',
    labelKey: 'voiceAssistant.actions.openLoopGraph',
    patterns: ['loop graph', 'loops graph', '循环图'],
  },
  {
    id: 'new_chat_session',
    labelKey: 'voiceAssistant.actions.newChatSession',
    patterns: ['new chat', 'new session', '新建对话', '新对话'],
  },
] as const

/** Actions that are wired in phase 1 vs still stubbed. */
export const WIRED_VOICE_DEVTOOL_ACTIONS: ReadonlySet<VoiceDevToolActionId> = new Set([
  'open_settings',
  'open_command_palette',
  'toggle_left_panel',
  'toggle_right_panel',
  'toggle_terminal',
  'open_function_map',
  'open_code',
  'open_browser',
  'open_spatial_captures',
  'open_session_graph',
  'open_loop_graph',
  'new_chat_session',
])

/**
 * Still refused after DeskDive computer-use. Window control / system automation
 * go through DeskDive MCP (see voiceDesktopComputerUse). Local-app open stays
 * on the Phase-2 fast path.
 */
export const STUBBED_VOICE_CAPABILITIES = [
  'send_external_messages',
  'purchases',
  'oauth_account_connect',
] as const

export function matchVoiceDevToolAction(utterance: string): VoiceDevToolAction | null {
  const normalized = utterance.toLowerCase().replace(/\s+/g, ' ').trim()
  if (!normalized) return null

  let best: VoiceDevToolAction | null = null
  let bestLen = 0
  for (const action of VOICE_DEVTOOL_ACTIONS) {
    for (const pattern of action.patterns) {
      if (normalized.includes(pattern) && pattern.length > bestLen) {
        best = action
        bestLen = pattern.length
      }
    }
  }
  return best
}
