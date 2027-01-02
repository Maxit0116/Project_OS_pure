import type {
  MainPromptContextRef,
  PromptContextSnapshot,
  PromptPresentation,
  PromptSurfaceId,
  PromptTargetId,
} from '@contracts/main-prompt'
import type { CanvasOverlay } from './chatSessionStore'
import { getEditorSelection } from '../components/CodeEditor/editorSelection'
import { useBottomDockStore } from './bottomDockStore'
import { useBrowserStore } from './browserStore'
import { useChatSessionStore } from './chatSessionStore'
import { useDiagramGraphStore } from './diagramGraphStore'
import { useReminderGraphStore } from './reminderGraphStore'
import { useSpatialCaptureStore } from './spatialCaptureStore'
import { useTerminalStore } from './terminalStore'
import { useWorkbenchStore } from './workbenchStore'
import {
  resolvePromptSurfaceId,
  type PromptContextPriorityInput,
} from '../components/MainPrompt/mainPromptContext'

let lastSurfaceId: PromptSurfaceId | null = null

export function rememberMainPromptSurface(surfaceId: PromptSurfaceId | null): void {
  if (surfaceId) lastSurfaceId = surfaceId
}

export function getLastMainPromptSurface(): PromptSurfaceId | null {
  return lastSurfaceId
}

export function resetLastMainPromptSurface(): void {
  lastSurfaceId = null
}

export function overlayPromptSurface(overlay: CanvasOverlay): PromptSurfaceId | null {
  if (overlay === 'none' || overlay === 'session' || overlay === 'loop') return null
  return overlay
}

function overlaySurfaceId(overlay: CanvasOverlay): PromptSurfaceId | null {
  return overlayPromptSurface(overlay)
}

function centerSurfaceId(tab: string): PromptSurfaceId | null {
  switch (tab) {
    case 'function-map':
    case 'code':
    case 'spatial-captures':
    case 'organization':
    case 'loops':
    case 'sessions':
    case 'browser':
    case 'marketplace':
    case 'agent-flow':
    case 'settings':
      return tab
    case 'diagram-graph':
      return 'diagram'
    case 'github-graph':
      return 'github'
    case 'reminder-graph':
      return 'reminder'
    default:
      return null
  }
}

function bottomSurfaceId(): PromptSurfaceId | null {
  const dock = useBottomDockStore.getState()
  if (!dock.open) return null
  if (dock.activeView === 'activity') return 'bottom-activity'
  if (dock.activeView === 'services') return 'bottom-services'
  if (dock.activeView === 'diagnostics') return 'bottom-diagnostics'
  return 'bottom-terminal'
}

export function collectPromptContextPriority(
  lastVisible: boolean,
): PromptContextPriorityInput {
  const workbench = useWorkbenchStore.getState()
  const sessions = useChatSessionStore.getState()
  const loading = workbench.phase === 'loading'
  const welcome = !loading && (workbench.phase !== 'ready' || !workbench.project)
  return {
    blockingModal: false,
    lastSurfaceId: lastSurfaceId,
    lastSurfaceVisible: lastVisible,
    overlaySurfaceId: overlaySurfaceId(sessions.canvasOverlay),
    centerSurfaceId: welcome || loading ? null : centerSurfaceId(workbench.centerTab),
    chatVisible: workbench.rightPanelOpen,
    welcome,
    loading,
  }
}

export function resolveActivePromptSurface(
  lastVisible: boolean,
  blockingModal: boolean,
): PromptSurfaceId | null {
  const priority = collectPromptContextPriority(lastVisible)
  priority.blockingModal = blockingModal
  if (!lastVisible && lastSurfaceId && isBottomSurface(lastSurfaceId)) {
    priority.lastSurfaceId = bottomSurfaceId() ?? lastSurfaceId
    priority.lastSurfaceVisible = Boolean(bottomSurfaceId())
  }
  return resolvePromptSurfaceId(priority)
}

function isBottomSurface(id: PromptSurfaceId): boolean {
  return id.startsWith('bottom-')
}

function nodeLabel(nodeId: string): string {
  const node = useWorkbenchStore.getState().graph?.nodes.find((item) => item.id === nodeId)
  return node?.name ?? nodeId
}

export function capturePromptSnapshot(surfaceId: PromptSurfaceId): PromptContextSnapshot {
  const workbench = useWorkbenchStore.getState()
  const diagram = useDiagramGraphStore.getState()
  const reminder = useReminderGraphStore.getState()
  const chat = useChatSessionStore.getState()
  const refs: MainPromptContextRef[] = []
  const mode: Record<string, string> = {}
  let title: string = surfaceId

  if (surfaceId === 'function-map' && workbench.selectedNodeId) {
    refs.push({
      kind: 'node',
      id: workbench.selectedNodeId,
      label: nodeLabel(workbench.selectedNodeId),
    })
    title = nodeLabel(workbench.selectedNodeId)
  } else if (surfaceId === 'function-map') {
    title = workbench.project?.displayName || workbench.project?.projectId || 'Function Map'
  }

  if (surfaceId === 'code' || surfaceId === 'left') {
    const selection = getEditorSelection()
    const filePath = workbench.selectedFilePath
    if (selection?.text.trim()) {
      refs.push({
        kind: 'selection',
        id: selection.path,
        label: `${selection.path.split('/').pop() || selection.path}:${selection.startLine}-${selection.endLine}`,
        meta: {
          startLine: String(selection.startLine),
          endLine: String(selection.endLine),
          text: selection.text.slice(0, 1200),
        },
      })
      title = selection.path.split('/').pop() || selection.path
    } else if (filePath) {
      refs.push({ kind: 'file', id: filePath, label: filePath })
      title = filePath.split('/').pop() || filePath
    } else if (workbench.selectedNodeId) {
      refs.push({
        kind: 'node',
        id: workbench.selectedNodeId,
        label: nodeLabel(workbench.selectedNodeId),
      })
      title = nodeLabel(workbench.selectedNodeId)
    } else if (surfaceId === 'code') {
      title = 'Code'
    }
  }

  if (surfaceId === 'diagram' || surfaceId === 'wireframe') {
    mode.typeHint = diagram.typeHint
    mode.refineMode = diagram.refineMode ? '1' : '0'
    mode.surfaceMode = diagram.surfaceMode
    if (diagram.currentArtifactId) {
      const artifact = diagram.artifacts.find((item) => item.id === diagram.currentArtifactId)
      refs.push({
        kind: 'diagram',
        id: diagram.currentArtifactId,
        label: artifact?.title || diagram.currentArtifactId,
      })
      title = artifact?.title || 'Diagram Graph'
    } else {
      title = diagram.surfaceMode === 'wireframe' ? 'Wireframe' : 'Diagram Graph'
    }
  }

  if (surfaceId === 'reminder') {
    mode.selectedDate = reminder.selectedDate
    if (reminder.selectedId) {
      refs.push({
        kind: 'reminder',
        id: reminder.selectedId,
        label: reminder.selectedId,
      })
    }
    title = 'Reminder Graph'
  }

  if (surfaceId === 'chat' || surfaceId === 'chat-history') {
    if (chat.activeSessionId) {
      refs.push({
        kind: 'session',
        id: chat.activeSessionId,
        label: chat.activeSessionId,
      })
    }
    mode.chatMode = workbench.chatMode
    title = 'Chat'
  }

  if (surfaceId === 'settings') {
    title = 'Settings'
    if (workbench.settingsFocusView) mode.settingsView = workbench.settingsFocusView
  }
  if (surfaceId === 'welcome' || surfaceId === 'loading') title = 'Project OS'
  if (surfaceId === 'sessions') {
    title = 'Sessions'
    if (chat.activeSessionId) {
      refs.push({
        kind: 'session',
        id: chat.activeSessionId,
        label: chat.activeSessionId,
      })
    }
  }
  if (surfaceId === 'organization') title = 'Organization'
  if (surfaceId === 'loops') title = 'Loops'
  if (surfaceId === 'github') {
    title = 'GitHub'
    const branch = chat.githubGraphFocusBranch
    if (branch) {
      refs.push({ kind: 'commit', id: branch, label: branch, meta: { branch } })
    }
  }
  if (surfaceId === 'browser') {
    const browser = useBrowserStore.getState()
    const tab = browser.tabs.find((item) => item.id === browser.activeTabId)
    title = tab?.title || 'Browser'
    if (tab?.url) {
      refs.push({
        kind: 'url',
        id: tab.id,
        label: tab.title || tab.url,
        meta: { url: tab.url },
      })
    }
  }
  if (surfaceId === 'marketplace') title = 'Marketplace'
  if (surfaceId === 'agent-flow') title = 'Agent Flow'
  if (surfaceId === 'spatial' || surfaceId === 'spatial-captures') {
    title = 'Spatial Captures'
    const spatial = useSpatialCaptureStore.getState()
    for (const id of spatial.selectedSessionIds.slice(0, 4)) {
      refs.push({ kind: 'capture', id, label: id })
    }
  }
  if (surfaceId === 'bottom-terminal') {
    title = 'Terminal'
    const terminal = useTerminalStore.getState()
    const pane = terminal.panes.find((item) => item.id === terminal.focusedPaneId)
    const tabId = pane?.activeTabId
    const tab = tabId ? terminal.tabs[tabId] : null
    if (tab) {
      refs.push({ kind: 'terminal', id: tab.id, label: tab.title })
    }
  }
  if (surfaceId === 'bottom-activity') title = 'Activity'
  if (surfaceId === 'bottom-services') title = 'Services'
  if (surfaceId === 'bottom-diagnostics') title = 'Diagnostics'
  if (surfaceId === 'left' && title === 'left') title = 'Sidebar'

  return {
    projectId: workbench.project?.projectId ?? null,
    surfaceId,
    capturedAt: new Date().toISOString(),
    title,
    refs,
    mode,
    focusRestore: { surfaceId },
  }
}

export function presentationForSnapshot(
  snapshot: PromptContextSnapshot,
  labels: {
    placeholder: (surface: PromptSurfaceId, title: string) => string
  },
): PromptPresentation {
  const targetId = targetForSurface(snapshot.surfaceId)
  const capability =
    snapshot.surfaceId === 'diagram'
      ? 'diagram-generate'
      : snapshot.surfaceId === 'wireframe'
        ? 'wireframe-generate'
        : snapshot.surfaceId === 'reminder'
          ? 'reminder-authoring'
          : snapshot.surfaceId === 'organization'
            ? 'organization-steer'
            : snapshot.surfaceId === 'loops'
              ? 'loop-authoring'
              : snapshot.surfaceId === 'marketplace'
                ? 'marketplace-compose'
                : snapshot.surfaceId === 'function-map' && snapshot.refs.some((ref) => ref.kind === 'node')
                  ? 'node-prompt'
                  : snapshot.surfaceId === 'chat' || snapshot.surfaceId === 'chat-history'
                    ? 'chat'
                    : 'fallback-chat'
  return {
    surfaceId: snapshot.surfaceId,
    targetId,
    title: snapshot.title,
    placeholder: labels.placeholder(snapshot.surfaceId, snapshot.title),
    capability,
  }
}

export function targetForSurface(surfaceId: PromptSurfaceId): PromptTargetId {
  if (surfaceId === 'function-map') return 'function-map'
  if (surfaceId === 'diagram') return 'diagram'
  if (surfaceId === 'wireframe') return 'wireframe'
  if (surfaceId === 'chat' || surfaceId === 'chat-history') return 'chat'
  if (surfaceId === 'reminder') return 'reminder'
  if (surfaceId === 'organization') return 'organization_v2'
  if (surfaceId === 'loops') return 'loops'
  if (surfaceId === 'sessions') return 'session-graph'
  if (surfaceId === 'github') return 'github'
  if (surfaceId === 'browser') return 'browser'
  if (surfaceId === 'spatial' || surfaceId === 'spatial-captures') return 'spatial'
  if (surfaceId === 'marketplace') return 'marketplace'
  if (surfaceId === 'code') return 'code'
  if (surfaceId === 'settings') return 'settings'
  if (surfaceId === 'welcome' || surfaceId === 'loading') return 'welcome'
  if (surfaceId.startsWith('bottom-terminal')) return 'terminal'
  return 'chat'
}

export function primaryRefId(snapshot: PromptContextSnapshot): string | null {
  return snapshot.refs[0]?.id ?? null
}
