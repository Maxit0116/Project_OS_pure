import { dispatchCommandPalette } from '../../appMenu/commandPaletteController'
import { useBottomDockStore } from '../../state/bottomDockStore'
import { useChatSessionStore } from '../../state/chatSessionStore'
import { useWorkbenchStore } from '../../state/workbenchStore'
import type { VoiceDevToolActionId } from './voiceAgentActions'

export type VoiceActionExecutionResult =
  | { ok: true }
  | { ok: false; reason: 'not_wired' | 'failed'; message?: string }

/**
 * Execute a phase-1 DevTool-internal action.
 * Does not open AI Chat unless the action explicitly toggles the right panel
 * or creates a chat session (without forcing the panel open for new_chat_session).
 */
export async function executeVoiceDevToolAction(
  actionId: VoiceDevToolActionId,
): Promise<VoiceActionExecutionResult> {
  const workbench = useWorkbenchStore.getState()
  const chat = useChatSessionStore.getState()

  try {
    switch (actionId) {
      case 'open_settings':
        workbench.setSettingsOpen(true)
        return { ok: true }
      case 'open_command_palette':
        dispatchCommandPalette('toggle')
        return { ok: true }
      case 'toggle_left_panel':
        workbench.setLeftPanelOpen(!workbench.leftPanelOpen)
        return { ok: true }
      case 'toggle_right_panel':
        workbench.setRightPanelOpen(!workbench.rightPanelOpen)
        return { ok: true }
      case 'toggle_terminal':
        useBottomDockStore.getState().togglePanel()
        return { ok: true }
      case 'open_function_map':
        workbench.setCenterTab('function-map')
        return { ok: true }
      case 'open_code':
        workbench.setCenterTab('code')
        return { ok: true }
      case 'open_browser':
        workbench.setCenterTab('browser')
        return { ok: true }
      case 'open_spatial_captures':
        workbench.setCenterTab('spatial-captures')
        return { ok: true }
      case 'open_session_graph':
        chat.setSessionGraphOpen(true)
        return { ok: true }
      case 'open_loop_graph':
        chat.setLoopGraphOpen(true)
        return { ok: true }
      case 'new_chat_session':
        await chat.createSession({ seedWelcome: true, activate: true, chatMode: 'ask' })
        // Intentionally do not force-open the right chat sidebar.
        return { ok: true }
      default:
        return { ok: false, reason: 'not_wired' }
    }
  } catch (error) {
    return {
      ok: false,
      reason: 'failed',
      message: error instanceof Error ? error.message : String(error),
    }
  }
}
