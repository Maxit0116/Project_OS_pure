import { clearSandboxNotifications, seedSandboxNotifications } from './notificationsFixture'

export type SandboxModuleId =
  | 'workspace-graph'
  | 'center-panel'
  | 'agent-chat'
  | 'notifications-tasks'
  | 'team-marketplace'
  | 'settings-states'

export type SandboxUiState = 'populated' | 'empty' | 'loading' | 'error'

export interface SandboxModuleMeta {
  id: SandboxModuleId
  label: string
  description: string
}

export const SANDBOX_MODULES: readonly SandboxModuleMeta[] = [
  {
    id: 'workspace-graph',
    label: 'Workspace & Graph',
    description: 'Feature / architecture / code graph with edges, statuses, and selection.',
  },
  {
    id: 'center-panel',
    label: 'Center Panel',
    description: 'Docs, code, diff, and interactive wireframe surfaces.',
  },
  {
    id: 'agent-chat',
    label: 'Agent Chat',
    description: 'Multi-turn chat, tool calls, plan steps, and Agent Flow timeline.',
  },
  {
    id: 'notifications-tasks',
    label: 'Notifications & Tasks',
    description: 'Notification kinds/severities plus reminder / task board states.',
  },
  {
    id: 'team-marketplace',
    label: 'Team & Marketplace',
    description: 'Plugins, skills, connectors, and teammate agents.',
  },
  {
    id: 'settings-states',
    label: 'Settings & States',
    description: 'Settings panels plus loading, empty, and error banners.',
  },
] as const

export async function enableSandboxModule(moduleId: SandboxModuleId): Promise<void> {
  await disableAllSandboxSamples()

  switch (moduleId) {
    case 'workspace-graph': {
      const [
        { useDiagramGraphSampleStore },
        { useGithubGraphSampleStore },
        { useChatSessionStore },
      ] = await Promise.all([
        import('../../components/DiagramGraph/sample/diagramGraphSampleStore'),
        import('../../components/GithubGraph/sample/githubGraphSampleStore'),
        import('../../state/chatSessionStore'),
      ])
      useDiagramGraphSampleStore.getState().enable('gallery', { linkSessions: false })
      useGithubGraphSampleStore.getState().enable('partition')
      useChatSessionStore.getState().setGithubGraphOpen(true)
      useChatSessionStore.getState().setDiagramGraphOpen(true)
      break
    }
    case 'center-panel': {
      const [{ useBrowserHtmlDocSampleStore }, { useDiagramGraphSampleStore }] = await Promise.all([
        import('../../components/Browser/sample/browserHtmlDocSampleStore'),
        import('../../components/DiagramGraph/sample/diagramGraphSampleStore'),
      ])
      useBrowserHtmlDocSampleStore.getState().openSample('gallery')
      useDiagramGraphSampleStore.getState().enable('ui-wireframe', { linkSessions: false })
      break
    }
    case 'agent-chat': {
      const [{ useAgentFlowSampleStore }, { useChatSessionStore }] = await Promise.all([
        import('../../components/AgentFlow/sample/agentFlowSampleStore'),
        import('../../state/chatSessionStore'),
      ])
      useAgentFlowSampleStore.getState().enable('agent')
      useChatSessionStore.getState().presentAgentFlow()
      break
    }
    case 'notifications-tasks': {
      const { useReminderGraphSampleStore } = await import(
        '../../components/ReminderGraph/sample/reminderGraphSampleStore'
      )
      seedSandboxNotifications('full_mac_pass')
      useReminderGraphSampleStore.getState().openSample('day')
      break
    }
    case 'team-marketplace': {
      const { useReminderGraphSampleStore } = await import(
        '../../components/ReminderGraph/sample/reminderGraphSampleStore'
      )
      useReminderGraphSampleStore.getState().openSample('day')
      break
    }
    case 'settings-states':
      break
  }
}

export async function disableAllSandboxSamples(): Promise<void> {
  clearSandboxNotifications()
  const [
    { useDiagramGraphSampleStore },
    { useGithubGraphSampleStore },
    { useBrowserHtmlDocSampleStore },
    { useAgentFlowSampleStore },
    { useReminderGraphSampleStore },
    { useSessionGraphSampleStore },
  ] = await Promise.all([
    import('../../components/DiagramGraph/sample/diagramGraphSampleStore'),
    import('../../components/GithubGraph/sample/githubGraphSampleStore'),
    import('../../components/Browser/sample/browserHtmlDocSampleStore'),
    import('../../components/AgentFlow/sample/agentFlowSampleStore'),
    import('../../components/ReminderGraph/sample/reminderGraphSampleStore'),
    import('../../components/SessionGraph/sample/sessionGraphSampleStore'),
  ])
  useDiagramGraphSampleStore.getState().disable()
  useGithubGraphSampleStore.getState().disable()
  useBrowserHtmlDocSampleStore.getState().disable()
  useAgentFlowSampleStore.getState().disable()
  useReminderGraphSampleStore.getState().disable()
  await useSessionGraphSampleStore.getState().disable()
}
