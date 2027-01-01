import type { IconName } from '../../components/ui/iconRegistry'
import { isDesktopApp } from '../../data/clientMode'
import {
  countUnreadNotifications,
  openReminderNotifications,
} from '../../notifications/openReminderNotifications'
import { useChatSessionStore } from '../../state/chatSessionStore'
import { useNotificationCenterStore } from '../../state/notificationCenterStore'
import { useWorkbenchStore, type CenterTab } from '../../state/workbenchStore'

/**
 * Unique primary-sector icons for the Stage Radial dial.
 * Checked by `npm run lint:icons` for distinct `view.*` navigation icons.
 * Parent icons for multi-secondary sectors must not reuse any child icon.
 */
export const STAGE_RADIAL_PRIMARY_ICONS = [
  'view.functionMap',
  'view.code',
  'view.sessions',
  'view.organization',
  'view.graphs',
  'view.reminders',
  'view.agentFlow',
  'view.tools',
] as const satisfies readonly IconName[]

export type StageRadialSectorId =
  | 'function-map'
  | 'code'
  | 'sessions'
  | 'organization'
  | 'graphs'
  | 'reminders'
  | 'agent-flow'
  | 'tools'

export type StageRadialActionId =
  | StageRadialSectorId
  | 'spatial-captures'
  | 'diff-review'
  | 'diagram-graph'
  | 'github-graph'
  | 'notifications'
  | 'reminder-graph'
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

function openDiffReview(): void {
  const wb = useWorkbenchStore.getState()
  wb.openCenterTab('code')
  wb.setCodeSubTab('diff')
}

function chat() {
  return useChatSessionStore.getState()
}

function openAgentFlowView(mode: 'timeline' | 'pool'): void {
  chat().presentAgentFlow()
  useWorkbenchStore.getState().setAgentFlowViewMode(mode)
}

function openRemindersPrimary(): void {
  const reminderOpen = chat().reminderGraphOpen
  const unread = countUnreadNotifications(useNotificationCenterStore.getState().items)
  if (!reminderOpen && unread > 0) {
    void openReminderNotifications()
  } else {
    chat().toggleReminderGraph()
  }
}

/**
 * Eight primary sectors + secondary bloom actions.
 * Preserves every CenterTab / canvasOverlay entry point from the former stage rail.
 */
export function buildStageRadialSectors(): StageRadialSector[] {
  const desktop = isDesktopApp()

  const toolsSecondary: StageRadialSecondaryAction[] = []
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
      id: 'code',
      icon: 'view.code',
      labelKey: 'centerTabs.codeDiff',
      previewKey: 'topBar.stageRadial.preview.diff',
      run: openCodeEditor,
      secondary: [
        {
          id: 'code',
          icon: 'view.codeFiles',
          labelKey: 'centerTabs.codeDiff',
          run: openCodeEditor,
        },
        {
          id: 'diff-review',
          icon: 'view.diffReview',
          labelKey: 'topBar.stageRadial.actions.diffReview',
          run: openDiffReview,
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
          id: 'spatial-captures',
          icon: 'view.spatialCaptures',
          labelKey: 'centerTabs.spatialCaptures',
          run: () => openCenterTab('spatial-captures'),
        },
      ],
    },
    {
      id: 'reminders',
      icon: 'view.reminders',
      labelKey: 'topBar.stageRadial.sectors.reminders',
      previewKey: 'topBar.stageRadial.preview.reminders',
      run: openRemindersPrimary,
      secondary: [
        {
          id: 'notifications',
          icon: 'view.notifications',
          labelKey: 'topBar.stageRadial.actions.notifications',
          run: () => {
            void openReminderNotifications()
          },
        },
        {
          id: 'reminder-graph',
          icon: 'view.reminderGraph',
          labelKey: 'chat.reminderGraph.title',
          run: () => openCenterTab('reminder-graph'),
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
        if (desktop) openCenterTab('browser')
        else openCenterTab('marketplace')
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
    return { icon: 'view.reminderGraph', labelKey: 'chat.reminderGraph.title', sectorId: 'reminders' }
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
      return { icon: 'view.code', labelKey: 'centerTabs.codeDiff', sectorId: 'code' }
    case 'sessions':
      return { icon: 'view.sessions', labelKey: 'centerTabs.sessions', sectorId: 'sessions' }
    case 'organization':
      return {
        icon: 'view.organization',
        labelKey: 'centerTabs.organization',
        sectorId: 'organization',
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
      return {
        icon: 'view.reminderGraph',
        labelKey: 'chat.reminderGraph.title',
        sectorId: 'reminders',
      }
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
