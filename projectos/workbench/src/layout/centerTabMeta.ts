import type { IconName } from '../components/ui/iconRegistry'
import type { CenterTab } from '../state/centerTabs'

export interface CenterTabMeta {
  id: CenterTab
  icon: IconName
  labelKey: string
}

export const CENTER_TAB_META: Record<CenterTab, CenterTabMeta> = {
  'function-map': {
    id: 'function-map',
    icon: 'view.functionMap',
    labelKey: 'centerTabs.functionMap',
  },
  code: {
    id: 'code',
    icon: 'view.code',
    labelKey: 'centerTabs.codeDiff',
  },
  sessions: {
    id: 'sessions',
    icon: 'view.sessions',
    labelKey: 'centerTabs.sessions',
  },
  organization: {
    id: 'organization',
    icon: 'view.organization',
    labelKey: 'centerTabs.organization',
  },
  loops: {
    id: 'loops',
    icon: 'view.loops',
    labelKey: 'centerTabs.loops',
  },
  'spatial-captures': {
    id: 'spatial-captures',
    icon: 'view.spatialCaptures',
    labelKey: 'centerTabs.spatialCaptures',
  },
  browser: {
    id: 'browser',
    icon: 'view.browser',
    labelKey: 'centerTabs.browser',
  },
  'agent-flow': {
    id: 'agent-flow',
    icon: 'view.agentFlow',
    labelKey: 'centerTabs.agentFlow',
  },
  'diagram-graph': {
    id: 'diagram-graph',
    icon: 'view.diagramGraph',
    labelKey: 'centerTabs.diagramGraph',
  },
  'github-graph': {
    id: 'github-graph',
    icon: 'view.githubGraph',
    labelKey: 'centerTabs.githubGraph',
  },
  'reminder-graph': {
    id: 'reminder-graph',
    icon: 'view.reminderGraph',
    labelKey: 'centerTabs.reminderGraph',
  },
  marketplace: {
    id: 'marketplace',
    icon: 'view.marketplace',
    labelKey: 'centerTabs.marketplace',
  },
  settings: {
    id: 'settings',
    icon: 'view.settings',
    labelKey: 'centerTabs.settings',
  },
}
