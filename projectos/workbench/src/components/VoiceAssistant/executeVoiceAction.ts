import { dispatchCommandPalette } from '../../appMenu/commandPaletteController'
import { isDesktopApp } from '../../data/clientMode'
import { useBottomDockStore } from '../../state/bottomDockStore'
import { centerTabHasLeftSidebar } from '../../state/centerTabs'
import { useChatSessionStore } from '../../state/chatSessionStore'
import { useWorkbenchStore } from '../../state/workbenchStore'
import type { VoiceDevToolActionId } from './voiceAgentActions'
import type { VoiceLocalAppAction } from './voiceLocalAppActions'
import { sanitizeLocalAppName } from './voiceLocalAppActions'

export type VoiceActionExecutionResult =
  | { ok: true; detail?: string }
  | {
      ok: false
      reason:
        | 'not_wired'
        | 'failed'
        | 'not_desktop'
        | 'platform_unsupported'
        | 'permission_denied'
        | 'invalid_target'
      message?: string
    }

/**
 * Execute a DevTool-internal action (Phase 1).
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
        // Preserve preference on tabs without a left rail (no blank sidebar).
        if (!centerTabHasLeftSidebar(workbench.centerTab)) return { ok: true }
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
        if (!isDesktopApp()) return { ok: false, reason: 'not_desktop' }
        chat.setBrowserOverlayOpen(true)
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

function localAppFailureMessage(error: string | undefined): {
  reason: Exclude<VoiceActionExecutionResult, { ok: true }>['reason']
  message: string
} {
  switch (error) {
    case 'platform_unsupported':
      return {
        reason: 'platform_unsupported',
        message:
          'Opening other local apps is currently supported on the macOS desktop app only.',
      }
    case 'permission_denied':
      return {
        reason: 'permission_denied',
        message:
          'macOS blocked app activation. Grant Accessibility / Automation permission for Project OS, then try again.',
      }
    case 'no_target':
      return {
        reason: 'invalid_target',
        message: 'No valid local app target was provided.',
      }
    case 'not_desktop':
      return {
        reason: 'not_desktop',
        message:
          'Local app control needs the Project OS desktop app (browser preview has no OS bridge).',
      }
    default:
      return {
        reason: 'failed',
        message:
          error?.trim() ||
          'Could not open that app. It may be missing, renamed, or blocked by the OS.',
      }
  }
}

/**
 * Phase 2: open/activate another local application after user confirmation.
 * Honest about desktop/platform/permission limits — never fakes success.
 */
export async function executeVoiceLocalAppAction(
  action: VoiceLocalAppAction,
): Promise<VoiceActionExecutionResult> {
  const appName = sanitizeLocalAppName(action.appName)
  if (!appName) {
    return {
      ok: false,
      reason: 'invalid_target',
      message: 'That app name is not a safe local-app target.',
    }
  }

  if (!isDesktopApp() || !window.projectOS?.shell?.openLocalApp) {
    const failure = localAppFailureMessage('not_desktop')
    return { ok: false, reason: failure.reason, message: failure.message }
  }

  try {
    const result = await window.projectOS.shell.openLocalApp({
      appName,
      ...(action.bundleId ? { bundleId: action.bundleId } : {}),
    })
    if (result.ok) {
      return {
        ok: true,
        detail: `Opened ${appName}${result.method ? ` (${result.method})` : ''}.`,
      }
    }
    const failure = localAppFailureMessage(result.error)
    return { ok: false, reason: failure.reason, message: failure.message }
  } catch (error) {
    return {
      ok: false,
      reason: 'failed',
      message: error instanceof Error ? error.message : String(error),
    }
  }
}
