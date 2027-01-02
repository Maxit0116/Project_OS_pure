import type { IconName } from '../../components/ui/iconRegistry'
import { isDesktopApp } from '../../data/clientMode'
import {
  countUnreadNotifications,
  openReminderChat,
  openReminderMailbox,
  openReminderSchedule,
  openReminderTeamboard,
} from '../../notifications/openReminderNotifications'
import { useChatSessionStore } from '../../state/chatSessionStore'
import { useCollaborationChatStore } from '../../state/collaborationChatStore'
import { useNotificationCenterStore } from '../../state/notificationCenterStore'
import { useReminderGraphStore, type ReminderGraphPage } from '../../state/reminderGraphStore'
import { useWorkbenchStore, type CenterTab } from '../../state/workbenchStore'

/**
 * Unique primary-sector icons for the Stage Radial dial.
 * Checked by `npm run lint:icons` for distinct `view.*` navigation icons.
 * Parent icons for multi-secondary sectors must not reuse any child icon.
 */
export const STAGE_RADIAL_PRIMARY_ICONS = [
  'view.functionMap',
  'view.planBoard',
  'view.sessions',
  'view.organization',
  'view.graphs',
  'view.inboxChat',
  'view.agentFlow',
  'view.tools',
] as const satisfies readonly IconName[]

export type StageRadialSectorId =
  | 'function-map'
  | 'plan-board'
  | 'sessions'
  | 'organization'
  | 'graphs'
  | 'inbox-chat'
  | 'agent-flow'
  | 'tools'

export type StageRadialActionId =
  | StageRadialSectorId
  | 'spatial-captures'
  | 'diff-review'
  | 'diagram-graph'
  | 'github-graph'
  | 'loops'
  | 'notifications'
  | 'reminder-graph'
  | 'schedule'
  | 'teamboard'
  | 'mailbox'
  | 'chat'
  | 'code'
  | 'browser'
  | 'marketplace'
  | 'agent-timeline'
  | 'agent-pool'

export interface StageRadialSecondaryAction {
  id: StageRadialActionId
  icon: IconName
  /** i18n key resolved via `ts(...)`. */
  labelKey: string
  /** Optional desktop-only gate. */
  desktopOnly?: boolean
  run: () => void
}

export interface StageRadialSector {
  id: StageRadialSectorId
  icon: IconName
  /** Short collapsed-pill / sector label. */
  labelKey: string
  /** Optional preview title override while hovering the sector. */
  previewKey?: string
  /** Primary click — same as first secondary when present. */
  run: () => void
  secondary: StageRadialSecondaryAction[]
}

function openCenterTab(tab: CenterTab): void {
  useWorkbenchStore.getState().openCenterTab(tab)
}

function openCodeEditor(): void {
  const wb = useWorkbenchStore.getState()
  wb.openCenterTab('code')
  wb.setCodeSubTab('editor')
}

function chat() {
  return useChatSessionStore.getState()
}

function openAgentFlowView(mode: 'timeline' | 'pool'): void {
  chat().presentAgentFlow()
  useWorkbenchStore.getState().setAgentFlowViewMode(mode)
}

function openInboxChatPrimary(): void {
  const reminderOpen = chat().reminderGraphOpen
  const page = useReminderGraphStore.getState().page
  const mode = useCollaborationChatStore.getState().mode
  const unread = countUnreadNotifications(useNotificationCenterStore.getState().items)
  if (!reminderOpen && unread > 0) {
    void openReminderMailbox()
    return
  }
  if (reminderOpen && page === 'notifications' && mode === 'chat') {
    void openReminderChat()
    return
  }
  void openReminderMailbox()
}

function openPlanBoardPrimary(): void {
  const reminderOpen = chat().reminderGraphOpen
  const page = useReminderGraphStore.getState().page
  if (reminderOpen && page === 'board') {
    void openReminderTeamboard()
    return
  }
  void openReminderSchedule()
}

/**
 * Eight primary sectors + secondary bloom actions.
 * Diff Review is intentionally omitted — use DiffReadyBanner / ChatPanel / Code→Diff.
 */
export function buildStageRadialSectors(): StageRadialSector[] {
  const desktop = isDesktopApp()

  const toolsSecondary: StageRadialSecondaryAction[] = [
    {
      id: 'code',
      icon: 'view.codeFiles',
      labelKey: 'centerTabs.codeDiff',
      run: openCodeEditor,
    },
  ]
  if (desktop) {
    toolsSecondary.push({
      id: 'browser',
      icon: 'view.browser',
      labelKey: 'centerTabs.browser',
      desktopOnly: true,
      run: () => openCenterTab('browser'),
    })
  }
  toolsSecondary.push({
    id: 'marketplace',
    icon: 'view.marketplace',
    labelKey: 'chat.marketplace.title',
    run: () => openCenterTab('marketplace'),
  })

  return [
    {
      id: 'function-map',
      icon: 'view.functionMap',
      labelKey: 'centerTabs.functionMap',
      run: () => openCenterTab('function-map'),
      secondary: [
        {
          id: 'function-map',
          icon: 'view.functionMap',
          labelKey: 'centerTabs.functionMap',
          run: () => openCenterTab('function-map'),
        },
      ],
    },
    {
      id: 'plan-board',
      icon: 'view.planBoard',
      labelKey: 'topBar.stageRadial.sectors.planBoard',
      previewKey: 'topBar.stageRadial.preview.planBoard',
      run: openPlanBoardPrimary,
      secondary: [
        {
          id: 'schedule',
          icon: 'view.schedule',
          labelKey: 'chat.reminderGraph.page.timeline',
          run: () => {
            void openReminderSchedule()
          },
        },
        {
          id: 'teamboard',
          icon: 'view.teamboard',
          labelKey: 'chat.reminderGraph.page.board',
          run: () => {
            void openReminderTeamboard()
          },
        },
      ],
    },
    {
      id: 'sessions',
      icon: 'view.sessions',
      labelKey: 'centerTabs.sessions',
      run: () => openCenterTab('sessions'),
      secondary: [
        {
          id: 'sessions',
          icon: 'view.sessions',
          labelKey: 'topBar.stageRadial.actions.openSessions',
          run: () => openCenterTab('sessions'),
        },
      ],
    },
    {
      id: 'organization',
      icon: 'view.organization',
      labelKey: 'centerTabs.organization',
      run: () => openCenterTab('organization'),
      secondary: [
        {
          id: 'organization',
          icon: 'view.organization',
          labelKey: 'centerTabs.organization',
          run: () => openCenterTab('organization'),
        },
      ],
    },
    {
      id: 'graphs',
      icon: 'view.graphs',
      labelKey: 'topBar.stageRadial.sectors.graphs',
      run: () => openCenterTab('diagram-graph'),
      secondary: [
        {
          id: 'diagram-graph',
          icon: 'view.diagramGraph',
          labelKey: 'chat.diagramGraph.title',
          run: () => openCenterTab('diagram-graph'),
        },
        {
          id: 'github-graph',
          icon: 'view.githubGraph',
          labelKey: 'chat.githubGraph.title',
          run: () => openCenterTab('github-graph'),
        },
        {
          id: 'loops',
          icon: 'view.loops',
          labelKey: 'centerTabs.loops',
          run: () => openCenterTab('loops'),
        },
        {
          id: 'spatial-captures',
          icon: 'view.spatialCaptures',
          labelKey: 'centerTabs.spatialCaptures',
          run: () => openCenterTab('spatial-captures'),
        },
      ],
    },
    {
      id: 'inbox-chat',
      icon: 'view.inboxChat',
      labelKey: 'topBar.stageRadial.sectors.inboxChat',
      previewKey: 'topBar.stageRadial.preview.inboxChat',
      run: openInboxChatPrimary,
      secondary: [
        {
          id: 'mailbox',
          icon: 'view.mailbox',
          labelKey: 'notificationCenter.mode.mailbox',
          run: () => {
            void openReminderMailbox()
          },
        },
        {
          id: 'chat',
          icon: 'view.chat',
          labelKey: 'notificationCenter.mode.chat',
          run: () => {
            void openReminderChat()
          },
        },
      ],
    },
    {
      id: 'agent-flow',
      icon: 'view.agentFlow',
      labelKey: 'agentFlow.title',
      previewKey: 'topBar.stageRadial.preview.agentFlow',
      run: () => openCenterTab('agent-flow'),
      secondary: [
        {
          id: 'agent-timeline',
          icon: 'view.agentFlowTimeline',
          labelKey: 'agentFlow.timeline',
          run: () => openAgentFlowView('timeline'),
        },
        {
          id: 'agent-pool',
          icon: 'view.agentPool',
          labelKey: 'agentFlow.pool.tab',
          run: () => openAgentFlowView('pool'),
        },
      ],
    },
    {
      id: 'tools',
      icon: 'view.tools',
      labelKey: 'topBar.stageRadial.sectors.tools',
      run: () => {
        openCodeEditor()
      },
      secondary: toolsSecondary,
    },
  ]
}

/**
 * Assert icon uniqueness for multi-secondary parents and within each group.
 * Used by unit tests — keep pure (no store side effects).
 */
export function assertStageRadialIconUniqueness(
  sectors: StageRadialSector[] = buildStageRadialSectors(),
): void {
  const primaryIcons = sectors.map((s) => s.icon)
  if (new Set(primaryIcons).size !== primaryIcons.length) {
    throw new Error(`Duplicate primary sector icons: ${primaryIcons.join(', ')}`)
  }

  for (const sector of sectors) {
    const secondaryIcons = sector.secondary.map((a) => a.icon)
    if (new Set(secondaryIcons).size !== secondaryIcons.length) {
      throw new Error(
        `Duplicate secondary icons under "${sector.id}": ${secondaryIcons.join(', ')}`,
      )
    }
    if (sector.secondary.length > 1 && secondaryIcons.includes(sector.icon)) {
      throw new Error(
        `Primary "${sector.id}" reuses secondary icon "${sector.icon}"`,
      )
    }
  }
}

function resolveReminderSubView(state: {
  reminderGraphPage?: ReminderGraphPage
  collaborationChatMode?: 'mailbox' | 'chat'
}): { icon: IconName; labelKey: string; sectorId: StageRadialSectorId } {
  const page = state.reminderGraphPage ?? 'timeline'
  if (page === 'board') {
    return {
      icon: 'view.teamboard',
      labelKey: 'chat.reminderGraph.page.board',
      sectorId: 'plan-board',
    }
  }
  if (page === 'notifications') {
    if (state.collaborationChatMode === 'chat') {
      return {
        icon: 'view.chat',
        labelKey: 'notificationCenter.mode.chat',
        sectorId: 'inbox-chat',
      }
    }
    return {
      icon: 'view.mailbox',
      labelKey: 'notificationCenter.mode.mailbox',
      sectorId: 'inbox-chat',
    }
  }
  return {
    icon: 'view.schedule',
    labelKey: 'chat.reminderGraph.page.timeline',
    sectorId: 'plan-board',
  }
}

/** Active hub icon / label from open overlay or center tab. */
export function resolveActiveStageHub(state: {
  centerTab: CenterTab
  browserOverlayOpen: boolean
  githubGraphOpen: boolean
  diagramGraphOpen: boolean
  reminderGraphOpen: boolean
  marketplaceOpen: boolean
  agentFlowOpen: boolean
  spatialCaptureOpen: boolean
  agentFlowViewMode?: 'timeline' | 'pool'
  codeSubTab?: 'editor' | 'diff'
  reminderGraphPage?: ReminderGraphPage
  collaborationChatMode?: 'mailbox' | 'chat'
}): { icon: IconName; labelKey: string; sectorId: StageRadialSectorId } {
  if (state.browserOverlayOpen) {
    return { icon: 'view.browser', labelKey: 'centerTabs.browser', sectorId: 'tools' }
  }
  if (state.marketplaceOpen) {
    return { icon: 'view.marketplace', labelKey: 'chat.marketplace.title', sectorId: 'tools' }
  }
  if (state.diagramGraphOpen) {
    return { icon: 'view.diagramGraph', labelKey: 'chat.diagramGraph.title', sectorId: 'graphs' }
  }
  if (state.githubGraphOpen) {
    return { icon: 'view.githubGraph', labelKey: 'chat.githubGraph.title', sectorId: 'graphs' }
  }
  if (state.reminderGraphOpen) {
    return resolveReminderSubView(state)
  }
  if (state.agentFlowOpen) {
    if (state.agentFlowViewMode === 'pool') {
      return { icon: 'view.agentPool', labelKey: 'agentFlow.pool.tab', sectorId: 'agent-flow' }
    }
    if (state.agentFlowViewMode === 'timeline') {
      return {
        icon: 'view.agentFlowTimeline',
        labelKey: 'agentFlow.timeline',
        sectorId: 'agent-flow',
      }
    }
    return { icon: 'view.agentFlow', labelKey: 'agentFlow.title', sectorId: 'agent-flow' }
  }
  if (state.spatialCaptureOpen || state.centerTab === 'spatial-captures') {
    return {
      icon: 'view.spatialCaptures',
      labelKey: 'centerTabs.spatialCaptures',
      sectorId: 'graphs',
    }
  }
  switch (state.centerTab) {
    case 'code':
      return {
        icon: state.codeSubTab === 'diff' ? 'view.diffReview' : 'view.code',
        labelKey:
          state.codeSubTab === 'diff'
            ? 'topBar.stageRadial.actions.diffReview'
            : 'centerTabs.codeDiff',
        sectorId: 'tools',
      }
    case 'sessions':
      return { icon: 'view.sessions', labelKey: 'centerTabs.sessions', sectorId: 'sessions' }
    case 'organization':
      return {
        icon: 'view.organization',
        labelKey: 'centerTabs.organization',
        sectorId: 'organization',
      }
    case 'loops':
      return {
        icon: 'view.loops',
        labelKey: 'centerTabs.loops',
        sectorId: 'graphs',
      }
    case 'browser':
      return { icon: 'view.browser', labelKey: 'centerTabs.browser', sectorId: 'tools' }
    case 'marketplace':
      return { icon: 'view.marketplace', labelKey: 'chat.marketplace.title', sectorId: 'tools' }
    case 'diagram-graph':
      return { icon: 'view.diagramGraph', labelKey: 'chat.diagramGraph.title', sectorId: 'graphs' }
    case 'github-graph':
      return { icon: 'view.githubGraph', labelKey: 'chat.githubGraph.title', sectorId: 'graphs' }
    case 'reminder-graph':
      return resolveReminderSubView(state)
    case 'agent-flow':
      return { icon: 'view.agentFlow', labelKey: 'agentFlow.title', sectorId: 'agent-flow' }
    case 'settings':
      return { icon: 'view.settings', labelKey: 'centerTabs.settings', sectorId: 'tools' }
    case 'function-map':
    default:
      return {
        icon: 'view.functionMap',
        labelKey: 'centerTabs.functionMap',
        sectorId: 'function-map',
      }
  }
}
