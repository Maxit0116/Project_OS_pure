/**
 * The 15 Stage Radial / settings surfaces the sample workspace must populate.
 * Includes `settings` (chrome entry, not a radial sector) and every StageRadialActionId
 * that opens a distinct operable view.
 */
export const STAGE_RADIAL_SAMPLE_VIEW_IDS = [
  'function-map',
  'code',
  'diff-review',
  'sessions',
  'organization',
  'diagram-graph',
  'github-graph',
  'spatial-captures',
  'notifications',
  'reminder-graph',
  'agent-timeline',
  'agent-pool',
  'browser',
  'marketplace',
  'settings',
] as const

export type StageRadialSampleViewId = (typeof STAGE_RADIAL_SAMPLE_VIEW_IDS)[number]
