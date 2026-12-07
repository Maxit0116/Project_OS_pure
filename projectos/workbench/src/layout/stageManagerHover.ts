/**
 * Shared Stage Manager–style hover timing for top rail + composer dock.
 * Keep both surfaces on the same collapse grace so they feel identical.
 * Exit motion (~duration-normal) continues after this delay on both surfaces.
 */
export const STAGE_MANAGER_COLLAPSE_DELAY_MS = 600

/** Center overlays that shrink the collapsed StageRail hit strip to the peep. */
export function isStageRailOverlayArmed(flags: {
  sessionGraphOpen?: boolean
  loopGraphOpen?: boolean
  githubGraphOpen?: boolean
  diagramGraphOpen?: boolean
  reminderGraphOpen?: boolean
  marketplaceOpen?: boolean
  agentFlowOpen?: boolean
  spatialCaptureOpen?: boolean
  settingsOpen?: boolean
}): boolean {
  return Boolean(
    flags.sessionGraphOpen ||
      flags.loopGraphOpen ||
      flags.githubGraphOpen ||
      flags.diagramGraphOpen ||
      flags.reminderGraphOpen ||
      flags.marketplaceOpen ||
      flags.agentFlowOpen ||
      flags.spatialCaptureOpen ||
      flags.settingsOpen,
  )
}
