/**
 * Stable selectors for the four core desktop flows.
 * Prefer data-testid / role + accessible name over CSS class names.
 */

export const welcome = {
  openSample: '[data-testid="welcome-open-sample"]',
  openProject: 'button:has-text("Open project"), button:has-text("打开项目")',
  recentSection: '[aria-label="Recent projects"], [aria-label="最近项目"]',
} as const

export const shell = {
  /** Main workbench root once a workspace is open (Function Map / stage rail present). */
  stageRail: '[aria-label*="Stage"], [data-stage-rail], nav',
  chatComposer: 'textarea, [contenteditable="true"]',
} as const

export const agent = {
  /** Chat send / Agent mode affordances — refine as testids land in workbench. */
  sendButton: 'button[type="submit"], button:has-text("Send"), button:has-text("发送")',
  applyButton: 'button:has-text("Apply"), button:has-text("应用")',
  pendingDecision: '[data-pending-decision], [role="dialog"]',
} as const

export const loops = {
  offlineQueueBadge: '[data-offline-queue], [data-testid*="offline"]',
  settleAction: 'button:has-text("Settle"), button:has-text("结算")',
} as const
