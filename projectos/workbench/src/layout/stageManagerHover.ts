/**
 * Shared Stage Manager–style hover timing for top rail + composer dock.
 * Keep both surfaces on the same collapse grace so they feel identical.
 * Exit motion (~duration-normal) continues after this delay on both surfaces.
 */
export const STAGE_MANAGER_COLLAPSE_DELAY_MS = 600

/** Center overlays that shrink the collapsed StageRail hit strip to the peep. */
export function isStageRailOverlayArmed(flags: {
  browserOverlayOpen?: boolean
  githubGraphOpen?: boolean
  diagramGraphOpen?: boolean
  reminderGraphOpen?: boolean
  marketplaceOpen?: boolean
  agentFlowOpen?: boolean
  spatialCaptureOpen?: boolean
  settingsOpen?: boolean
  /** Sessions is a center tab, but it uses the same overlay header chrome. */
  sessionsTabActive?: boolean
}): boolean {
  return Boolean(
    flags.browserOverlayOpen ||
      flags.githubGraphOpen ||
      flags.diagramGraphOpen ||
      flags.reminderGraphOpen ||
      flags.marketplaceOpen ||
      flags.agentFlowOpen ||
      flags.spatialCaptureOpen ||
      flags.settingsOpen ||
      flags.sessionsTabActive,
  )
}
