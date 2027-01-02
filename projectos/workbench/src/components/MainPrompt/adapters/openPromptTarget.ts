import type { PromptContextSnapshot, PromptTargetId } from '@contracts/main-prompt'
import { isDesktopApp } from '../../../data/clientMode'
import { useChatSessionStore } from '../../../state/chatSessionStore'
import { useDiagramGraphStore } from '../../../state/diagramGraphStore'
import { useLoopGraphStore } from '../../../state/loopGraphStore'
import { useReminderGraphStore } from '../../../state/reminderGraphStore'
import { useWorkbenchStore } from '../../../state/workbenchStore'
import { settingsViewForPrompt } from './settingsLocate'
import { waitForReady } from './waitForReady'

export async function openPromptTarget(
  target: PromptTargetId,
  snapshot: PromptContextSnapshot,
  prompt: string,
): Promise<void> {
  const chat = useChatSessionStore.getState()
  const workbench = useWorkbenchStore.getState()

  if (target === 'chat') {
    workbench.setRightPanelOpen(true)
    return
  }
  if (target === 'function-map') {
    chat.setCanvasOverlay('none')
    workbench.setCenterTab('function-map')
    const nodeId = snapshot.refs.find((ref) => ref.kind === 'node')?.id
    if (nodeId) await workbench.selectNode(nodeId)
    return
  }
  if (target === 'diagram') {
    chat.setDiagramGraphOpen(true)
    await useDiagramGraphStore.getState().ensureSkill()
    await useDiagramGraphStore.getState().loadForWorkspace()
    return
  }
  if (target === 'wireframe') {
    useDiagramGraphStore.getState().enterWireframeMode()
    return
  }
  if (target === 'reminder') {
    chat.setReminderGraphOpen(true)
    if (!useReminderGraphStore.getState().document) {
      await useReminderGraphStore.getState().loadForWorkspace()
    }
    return
  }
  if (target === 'loops') {
    chat.setLoopGraphOpen(true)
    if (!useLoopGraphStore.getState().document) {
      await useLoopGraphStore.getState().loadForWorkspace()
    }
    return
  }
  if (target === 'organization_v2') {
    chat.setOrganizationOpen(true)
    return
  }
  if (target === 'session-graph') {
    chat.setCanvasOverlay('none')
    workbench.setCenterTab('sessions')
    return
  }
  if (target === 'github') {
    const file = snapshot.refs.find((ref) => ref.kind === 'file' || ref.kind === 'selection')
    chat.setGithubGraphOpen(true)
    if (file?.meta?.branch) {
      chat.requestGithubGraphRefresh({ branch: file.meta.branch })
    } else {
      chat.requestGithubGraphRefresh()
    }
    return
  }
  if (target === 'browser') {
    if (isDesktopApp()) chat.setBrowserOverlayOpen(true)
    return
  }
  if (target === 'spatial') {
    chat.setSpatialCaptureOpen(true)
    return
  }
  if (target === 'marketplace') {
    chat.setMarketplaceOpen(true)
    return
  }
  if (target === 'code') {
    chat.setCanvasOverlay('none')
    workbench.setCenterTab('code')
    const path = snapshot.refs.find((ref) => ref.kind === 'file' || ref.kind === 'selection')?.id
    if (path) await workbench.selectFile(path)
    return
  }
  if (target === 'terminal') {
    const { useBottomDockStore } = await import('../../../state/bottomDockStore')
    useBottomDockStore.getState().openPanel('terminal')
    return
  }
  if (target === 'settings') {
    workbench.setSettingsOpen(true, settingsViewForPrompt(prompt))
    return
  }
}

export async function waitUntilPromptTargetReady(
  target: PromptTargetId,
  projectId: string,
): Promise<void> {
  const stillSameProject = () =>
    useWorkbenchStore.getState().project?.projectId === projectId

  if (target === 'reminder') {
    await waitForReady(
      () =>
        stillSameProject() &&
        useChatSessionStore.getState().canvasOverlay === 'reminder' &&
        useReminderGraphStore.getState().document != null &&
        !useReminderGraphStore.getState().busy,
      (listener) => {
        const unsubReminder = useReminderGraphStore.subscribe(listener)
        const unsubChat = useChatSessionStore.subscribe(listener)
        return () => {
          unsubReminder()
          unsubChat()
        }
      },
    )
    return
  }

  if (target === 'diagram' || target === 'wireframe') {
    await waitForReady(
      () =>
        stillSameProject() &&
        (useChatSessionStore.getState().canvasOverlay === 'diagram' ||
          useChatSessionStore.getState().canvasOverlay === 'wireframe') &&
        !useDiagramGraphStore.getState().busy,
      (listener) => {
        const unsubDiagram = useDiagramGraphStore.subscribe(listener)
        const unsubChat = useChatSessionStore.subscribe(listener)
        return () => {
          unsubDiagram()
          unsubChat()
        }
      },
    )
    return
  }

  if (target === 'loops') {
    await waitForReady(
      () =>
        stillSameProject() &&
        useWorkbenchStore.getState().centerTab === 'loops' &&
        useLoopGraphStore.getState().document != null &&
        !useLoopGraphStore.getState().authoringBusy,
      (listener) => {
        const unsubLoop = useLoopGraphStore.subscribe(listener)
        const unsubWorkbench = useWorkbenchStore.subscribe(listener)
        return () => {
          unsubLoop()
          unsubWorkbench()
        }
      },
    )
    return
  }

  if (target === 'organization_v2') {
    await waitForReady(
      () => stillSameProject() && useWorkbenchStore.getState().centerTab === 'organization',
      (listener) => useWorkbenchStore.subscribe(listener),
    )
  }
}
