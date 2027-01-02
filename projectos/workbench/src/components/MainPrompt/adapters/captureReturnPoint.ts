import type { MainPromptReturnPoint, PromptContextSnapshot } from '@contracts/main-prompt'
import { useChatSessionStore } from '../../../state/chatSessionStore'
import { useDiagramGraphStore } from '../../../state/diagramGraphStore'
import { useReminderGraphStore } from '../../../state/reminderGraphStore'
import { useWorkbenchStore } from '../../../state/workbenchStore'

export function captureMainPromptReturnPoint(
  snapshot: PromptContextSnapshot,
): MainPromptReturnPoint {
  const workbench = useWorkbenchStore.getState()
  const chat = useChatSessionStore.getState()
  return {
    surfaceId: snapshot.surfaceId,
    centerTab: workbench.centerTab,
    canvasOverlay: chat.canvasOverlay,
    selectedNodeId: workbench.selectedNodeId,
    selectedFilePath: workbench.selectedFilePath,
    diagramId: useDiagramGraphStore.getState().currentArtifactId,
    reminderId: useReminderGraphStore.getState().selectedId,
    title: snapshot.title,
  }
}

export async function restoreMainPromptReturnPoint(
  point: MainPromptReturnPoint,
): Promise<void> {
  const workbench = useWorkbenchStore.getState()
  const chat = useChatSessionStore.getState()
  if (
    point.centerTab === 'function-map' ||
    point.centerTab === 'spatial-captures' ||
    point.centerTab === 'code' ||
    point.centerTab === 'organization' ||
    point.centerTab === 'loops' ||
    point.centerTab === 'sessions'
  ) {
    workbench.setCenterTab(point.centerTab)
  }
  chat.setCanvasOverlay(point.canvasOverlay as typeof chat.canvasOverlay)
  if (point.selectedNodeId) await workbench.selectNode(point.selectedNodeId)
  if (point.selectedFilePath) await workbench.selectFile(point.selectedFilePath)
  if (point.diagramId) await useDiagramGraphStore.getState().selectArtifact(point.diagramId)
  if (point.reminderId) useReminderGraphStore.getState().selectItem(point.reminderId)
}
