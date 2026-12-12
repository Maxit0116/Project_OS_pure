import { conversationScopeFromSelection, useWorkbenchStore } from './workbenchStore'
import { useProductLabStore } from './productLabStore'
import { getStoreMessage } from '../i18n/storeMessages'
import { useChatSessionStore } from './chatSessionStore'

/**
 * Start the legacy DebugSession hypothesize/instrument pipeline for one Lab finding
 * (Deep Diagnose). Default acceptance path remains Lab checklist + verify.
 */
export async function startDeepDiagnoseFromFinding(findingId: string): Promise<void> {
  const wb = useWorkbenchStore.getState()
  const lab = useProductLabStore.getState()
  const finding = lab.document.findings.find((item) => item.id === findingId)
  if (!finding || !wb.project || !wb.client) return

  const bugDescription = [finding.title, finding.detail].filter(Boolean).join('\n\n')
  const scope = conversationScopeFromSelection(wb)
  const chatSessionId = useChatSessionStore.getState().activeSessionId
  try {
    const session = await wb.client.startDebugSession({
      projectId: wb.project.projectId,
      scope,
      bugDescription,
      ...(chatSessionId ? { chatSessionId } : {}),
    })
    useWorkbenchStore.setState({
      debugSession: session,
      rightPanelTab: 'chat',
      agentFlowSubject: 'debug',
    })
    wb.pushToast({
      type: 'info',
      message: getStoreMessage(wb.locale, 'productLab.deepDiagnose'),
      autoDismiss: 2800,
    })
  } catch (error) {
    wb.pushToast({
      type: 'error',
      message: error instanceof Error ? error.message : String(error),
      autoDismiss: 4000,
    })
  }
}
