import {
  DEFAULT_SESSION_WORKSPACE_PREFS,
  normalizeSessionWorkspacePrefs,
  type SessionWorkspacePrefs,
} from '@contracts/index'

const PREFS_KEY = 'projectos_session_workspace_prefs'
const FOCUS_KEY_PREFIX = 'projectos_session_workspace_focus_'

export function loadSessionWorkspacePreferences(): SessionWorkspacePrefs {
  try {
    const raw = localStorage.getItem(PREFS_KEY)
    if (!raw) return { ...DEFAULT_SESSION_WORKSPACE_PREFS }
    return normalizeSessionWorkspacePrefs(JSON.parse(raw) as Partial<SessionWorkspacePrefs>)
  } catch {
    return { ...DEFAULT_SESSION_WORKSPACE_PREFS }
  }
}

export function saveSessionWorkspacePreferences(prefs: SessionWorkspacePrefs): void {
  try {
    localStorage.setItem(PREFS_KEY, JSON.stringify(normalizeSessionWorkspacePrefs(prefs)))
  } catch {
    /* ignore */
  }
}

export function loadSessionWorkspaceFocus(
  projectId: string,
): Record<string, string | null> {
  try {
    const raw = localStorage.getItem(`${FOCUS_KEY_PREFIX}${projectId}`)
    if (!raw) return {}
    const parsed = JSON.parse(raw) as Record<string, string | null>
    return parsed && typeof parsed === 'object' ? parsed : {}
  } catch {
    return {}
  }
}

export function saveSessionWorkspaceFocus(
  projectId: string,
  focus: Record<string, string | null>,
): void {
  try {
    localStorage.setItem(`${FOCUS_KEY_PREFIX}${projectId}`, JSON.stringify(focus))
  } catch {
    /* ignore */
  }
}
