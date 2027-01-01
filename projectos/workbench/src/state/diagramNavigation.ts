import type { DiagramRef } from '@contracts/index'
import { diagramRefIsOpenable } from '@contracts/index'
import { isDiagramSampleArtifactId } from '../components/DiagramGraph/sample/diagramSampleLinks'
import { isSampleWorkspaceHydrationActive } from '../sampleWorkspace/sampleWorkspaceActive'
import { getStoreMessage } from '../i18n/storeMessages'
import { patchDiagramRef } from './agentDiagramRunner'
import { useChatSessionStore } from './chatSessionStore'
import { useDiagramGraphStore } from './diagramGraphStore'
import { useWorkbenchStore } from './workbenchStore'

export type DiagramOpenSource = 'chat' | 'agent-flow'

/**
 * Open a diagram in Diagram Graph. Resolves the artifact *before* opening the overlay so the
 * overlay's own workspace load keeps this selection instead of falling back to the newest one.
 * Returns false when the diagram no longer exists (deleted or never persisted).
 */
export async function openDiagramById(
  diagramId: string,
  opts: { from?: DiagramOpenSource } = {},
): Promise<boolean> {
  // Sample diagram ids belong to sample-ui-workbench hydration only.
  // Never auto-enable sample mode for normal repositories.
  if (
    isSampleWorkspaceHydrationActive() &&
    isDiagramSampleArtifactId(diagramId) &&
    !useDiagramGraphStore.getState().artifacts.some((item) => item.id === diagramId)
  ) {
    const { useDiagramGraphSampleStore } = await import(
      '../components/DiagramGraph/sample/diagramGraphSampleStore'
    )
    if (!useDiagramGraphSampleStore.getState().enabled) {
      useDiagramGraphSampleStore.getState().enable('gallery', { linkSessions: false })
    }
  }
  const diagrams = useDiagramGraphStore.getState()
  if (diagrams.surfaceMode !== 'diagram') {
    diagrams.setSurfaceMode('diagram')
    if (useDiagramGraphStore.getState().typeHint === 'ui-wireframe') {
      useDiagramGraphStore.getState().setTypeHint('auto')
    }
  }
  await useDiagramGraphStore.getState().selectArtifact(diagramId)
  if (useDiagramGraphStore.getState().currentArtifactId !== diagramId) {
    useDiagramGraphStore.getState().clearError()
    return false
  }
  useDiagramGraphStore
    .getState()
    .setReturnTo(opts.from === 'agent-flow' ? 'agent-flow' : null)
  useChatSessionStore.getState().setDiagramGraphOpen(true)
  return true
}

/** Jump target for chat cards and Agent Flow rows. Degrades honestly when the diagram is gone. */
export async function openDiagramFromRef(
  ref: DiagramRef,
  opts: { from?: DiagramOpenSource } = {},
): Promise<boolean> {
  if (!diagramRefIsOpenable(ref) || !ref.diagramId) return false
  const opened = await openDiagramById(ref.diagramId, opts)
  if (!opened) {
    // Deleted from Diagram Graph: keep the ref so the person can regenerate from its brief.
    patchDiagramRef(ref.refId, {
      status: 'failed',
      diagramId: undefined,
      error: 'removed',
    })
    const state = useWorkbenchStore.getState()
    state.pushToast({
      type: 'info',
      message: getStoreMessage(state.locale, 'chat.diagramRef.removedToast', { title: ref.title }),
      autoDismiss: 5000,
    })
  }
  return opened
}

/** Leave Diagram Graph and go back to the Agent Flow window it was opened from. */
export function returnFromDiagram(): void {
  const target = useDiagramGraphStore.getState().returnTo
  useDiagramGraphStore.getState().setReturnTo(null)
  if (target === 'agent-flow') useChatSessionStore.getState().presentAgentFlow()
  else useChatSessionStore.getState().setDiagramGraphOpen(false)
}
