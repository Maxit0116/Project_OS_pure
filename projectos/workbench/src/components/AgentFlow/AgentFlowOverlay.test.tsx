import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { useChatSessionStore } from '../../state/chatSessionStore'
import { useWorkbenchStore } from '../../state/workbenchStore'
import AgentFlowOverlay from './AgentFlowOverlay'

describe('AgentFlowOverlay', () => {
  it('renders the embedded Agent Flow workspace when mounted', () => {
    const html = renderToStaticMarkup(<AgentFlowOverlay />)
    expect(html).toContain('data-view="agent-flow"')
    expect(html).toContain('data-prompt-surface="agent-flow"')
  })

  it('does not reopen the same run after the user closes it', () => {
    useWorkbenchStore.setState({
      activeRunId: 'run-1',
      flowStatus: 'running',
      refineLoading: false,
      centerTab: 'function-map',
      openCenterTabs: ['function-map', 'code'],
    })
    useChatSessionStore.getState().presentAgentFlow()
    expect(useWorkbenchStore.getState().centerTab).toBe('agent-flow')
    useChatSessionStore.getState().closeAgentFlow()
    expect(useChatSessionStore.getState().agentFlowOpen).toBe(false)
    useChatSessionStore.getState().openAgentFlowForRun('run-1')
    expect(useChatSessionStore.getState().agentFlowOpen).toBe(false)

    useChatSessionStore.getState().openAgentFlowForRun('run-2')
    expect(useChatSessionStore.getState().agentFlowOpen).toBe(true)
    useChatSessionStore.getState().closeAgentFlow()
    useWorkbenchStore.setState({ activeRunId: null, flowStatus: 'idle' })
  })
})
