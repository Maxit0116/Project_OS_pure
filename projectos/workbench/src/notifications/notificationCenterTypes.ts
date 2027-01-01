export type AppNotificationKind =
  | 'agent_ask'
  | 'agent_diff'
  | 'reminder'
  | 'decision'
  | 'toast_error'
  | 'toast_warning'
  | 'toast_info'
  | 'first_principles_suggest'

export type AppNotificationDestination = 'ask' | 'diff' | 'reminder' | 'decisions' | 'none'

export type AppNotificationStatus = 'active' | 'archived'

/** Separate Mac-style stacks per notification family. */
export type NotificationStackGroup = 'ask' | 'diff' | 'reminder' | 'decision' | 'alert'

/** 0 = none, 1 = soft, 2 = soon, 3 = now */
export type NotificationUrgency = 0 | 1 | 2 | 3

/** 0 = noise, 1 = low, 2 = medium, 3 = high */
export type NotificationValueDensity = 0 | 1 | 2 | 3

export type NotificationClassification = {
  actionRequired: boolean
  urgency: NotificationUrgency
  valueDensity: NotificationValueDensity
  blocking: boolean
}

export type AppNotification = {
  id: string
  kind: AppNotificationKind
  title: string
  body: string
  destination: AppNotificationDestination
  runIds: string[]
  decisionId?: string
  status: AppNotificationStatus
  createdAt: number
  archivedAt?: number
  /** Shown via macOS Notification while the window was unfocused. */
  deliveredViaSystem?: boolean
  /**
   * Ephemeral banners live only in the active stack. Swipe / timeout / dismiss
   * always remove them — they never enter Notification Center.
   */
  ephemeral?: boolean
  /** Prompt text to seed First Principles when the suggest is accepted. */
  visionText?: string
  /** Auto-remove after this many ms while still active (ephemeral path). */
  autoDismissMs?: number
  /** Needs a human response / review before work can proceed. */
  actionRequired: boolean
  urgency: NotificationUrgency
  valueDensity: NotificationValueDensity
  /** Blocks agent / workflow progress until handled. */
  blocking?: boolean
  /** Optional deadline for time-critical ranking. */
  dueAt?: number
  /** User-pinned; surfaces in Starred view across kinds. */
  starred?: boolean
  /** Delivered directly to the mailbox without an instant banner. */
  silent?: boolean
  /** Session Graph review list associated with this notification. */
  sessionReview?: 'tidy' | 'sweep'
}

export type PushAppNotificationInput = {
  kind: AppNotificationKind
  title: string
  body: string
  destination?: AppNotificationDestination
  runIds?: string[]
  decisionId?: string
  /** When true, skip the in-app stack and archive immediately (system path). */
  deliveredViaSystem?: boolean
  /** Archive immediately without showing the in-app stack (toast history path). */
  archiveImmediately?: boolean
  ephemeral?: boolean
  visionText?: string
  autoDismissMs?: number
  actionRequired?: boolean
  urgency?: NotificationUrgency
  valueDensity?: NotificationValueDensity
  blocking?: boolean
  dueAt?: number
  starred?: boolean
  /** Store as unread in the mailbox without showing an instant banner. */
  silent?: boolean
  /**
   * Bypass the repo-open silent window and show an instant banner.
   * Reserved for direct immediate user-action feedback only.
   */
  urgent?: boolean
  sessionReview?: 'tidy' | 'sweep'
}

/**
 * DEV notification sample marker (`runIds`). Never navigate; never persist to NC storage.
 * Remove with the sample panel before production ship.
 */
export const NOTIFICATION_DEV_SAMPLE_RUN_ID = '__dev_notification_sample__'

/** Soft First Principles suggest: linger briefly, then drop without shelving. */
export const FIRST_PRINCIPLES_SUGGEST_AUTO_DISMISS_MS = 10_000

/**
 * Brief guard after appear so the arrival animation / finger-down doesn't
 * instantly dismiss. Mac banners are dismissible almost immediately — keep this short.
 */
export const NOTIFICATION_MIN_LINGER_MS = 300
/**
 * Right-swipe dismiss threshold — deliberate but natural on a Mac trackpad
 * (~¼–⅓ of a typical 340px notification card).
 */
export const NOTIFICATION_SWIPE_DISMISS_THRESHOLD_PX = 96
/**
 * Smooth 1:1 rightward travel cap (full card width+). Past the dismiss
 * threshold the card keeps sliding off-screen with progressive opacity fade —
 * no hard wall at 160/180px.
 */
export const NOTIFICATION_SWIPE_RIGHT_TRAVEL_MAX_PX = 360
/**
 * Left swipe elastic soft-limit. The card uses a tanh rubber-band so it never
 * truly hard-stops, but asymptotically resists travel past this point.
 */
export const NOTIFICATION_SWIPE_LEFT_MAX_PX = 80
/**
 * Furthest visual left travel allowed by the elastic model (`limit * 3`).
 * Display clipping must stay outside this distance so the card remains fully visible.
 */
export const NOTIFICATION_SWIPE_LEFT_TRAVEL_CAP_PX = NOTIFICATION_SWIPE_LEFT_MAX_PX * 3
/** Paint gutter: travel cap plus shadow/bleed so clipping never crops the card. */
export const NOTIFICATION_SWIPE_PAINT_GUTTER_PX = NOTIFICATION_SWIPE_LEFT_TRAVEL_CAP_PX + 16
/** @deprecated Use NOTIFICATION_SWIPE_LEFT_MAX_PX — swipe-left is the rubber-band / snap side. */
export const NOTIFICATION_SWIPE_RIGHT_MAX_PX = NOTIFICATION_SWIPE_LEFT_MAX_PX
/** @deprecated Left Clear rail removed — delete via ×. Kept for clamp defaults/tests. */
export const NOTIFICATION_SWIPE_DELETE_REVEAL_PX = NOTIFICATION_SWIPE_LEFT_MAX_PX
/** Snap-back duration — 380ms softens the magnetic pull vs a snappier 300ms. */
export const NOTIFICATION_SWIPE_SNAP_MS = 380
/** After the last swipe on any banner/toast, wait this long before restarting auto-shelve. */
export const NOTIFICATION_SWIPE_IDLE_RESUME_MS = 700
export const NOTIFICATION_CENTER_MAX_ARCHIVED = 100
export const NOTIFICATION_STACK_MAX_HEIGHT_PX = 420
/**
 * Instant banners auto-shelve into the storage center after this linger
 * (Mac temporary alert → Notification Center).
 */
export const NOTIFICATION_INSTANT_AUTO_SHELVE_MS = 8_000

/** Instant auto-shelve timer (also used by deprecated alias). */
export const NOTIFICATION_AUTO_ARCHIVE_MS = NOTIFICATION_INSTANT_AUTO_SHELVE_MS

export const NOTIFICATION_STACK_GROUP_ORDER: NotificationStackGroup[] = [
  'ask',
  'diff',
  'reminder',
  'decision',
  'alert',
]

export function stackGroupForKind(kind: AppNotificationKind): NotificationStackGroup {
  if (kind === 'agent_ask' || kind === 'first_principles_suggest') return 'ask'
  if (kind === 'agent_diff') return 'diff'
  if (kind === 'reminder') return 'reminder'
  if (kind === 'decision') return 'decision'
  return 'alert'
}

export function destinationForAgentKind(
  kind: 'ask' | 'diff' | 'reminder',
): AppNotificationDestination {
  return kind
}

export function kindForAgentDestination(
  destination: 'ask' | 'diff' | 'reminder',
): Extract<AppNotificationKind, 'agent_ask' | 'agent_diff' | 'reminder'> {
  if (destination === 'ask') return 'agent_ask'
  if (destination === 'diff') return 'agent_diff'
  return 'reminder'
}
