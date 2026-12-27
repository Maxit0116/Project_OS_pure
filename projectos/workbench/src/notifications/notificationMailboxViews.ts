import {
  NOTIFICATION_STACK_GROUP_ORDER,
  stackGroupForKind,
  type AppNotification,
  type NotificationStackGroup,
} from './notificationCenterTypes'
import { ensureNotificationClassification } from './classifyNotification'

/** Attention + type + lifecycle views for the Gmail-style mailbox sidebar. */
export type MailboxViewId =
  | 'needs_action'
  | 'time_critical'
  | 'high_signal'
  | 'low_signal'
  | 'starred'
  | 'inbox'
  | 'ask'
  | 'diff'
  | 'reminder'
  | 'decision'
  | 'alert'
  | 'all'
  | 'archived'

export type MailboxViewSection = 'attention' | 'type' | 'lifecycle'

export type MailboxViewDef = {
  id: MailboxViewId
  section: MailboxViewSection
  /** Strong badge (needs attention). */
  emphasizeBadge?: boolean
  /** When true, badge counts active only; otherwise total matching. */
  badgeActiveOnly?: boolean
}

export const MAILBOX_VIEW_ORDER: MailboxViewDef[] = [
  { id: 'needs_action', section: 'attention', emphasizeBadge: true, badgeActiveOnly: true },
  { id: 'time_critical', section: 'attention', emphasizeBadge: true, badgeActiveOnly: true },
  { id: 'high_signal', section: 'attention', badgeActiveOnly: true },
  { id: 'low_signal', section: 'attention', badgeActiveOnly: true },
  { id: 'starred', section: 'attention', badgeActiveOnly: false },
  { id: 'inbox', section: 'attention', badgeActiveOnly: true },
  { id: 'ask', section: 'type', badgeActiveOnly: true },
  { id: 'diff', section: 'type', badgeActiveOnly: true },
  { id: 'reminder', section: 'type', badgeActiveOnly: true },
  { id: 'decision', section: 'type', badgeActiveOnly: true },
  { id: 'alert', section: 'type', badgeActiveOnly: true },
  { id: 'all', section: 'lifecycle', badgeActiveOnly: false },
  { id: 'archived', section: 'lifecycle', badgeActiveOnly: false },
]

export const DEFAULT_MAILBOX_VIEW: MailboxViewId = 'needs_action'

const TYPE_VIEWS = new Set<MailboxViewId>(NOTIFICATION_STACK_GROUP_ORDER)

function isActive(item: AppNotification): boolean {
  return item.status === 'active' && !item.ephemeral
}

function isLowSignal(item: AppNotification): boolean {
  const row = ensureNotificationClassification(item)
  return row.valueDensity <= 1 && !row.actionRequired
}

export function matchesMailboxView(item: AppNotification, view: MailboxViewId): boolean {
  const row = ensureNotificationClassification(item)
  if (item.ephemeral && view !== 'all') return false

  switch (view) {
    case 'needs_action':
      return isActive(row) && row.actionRequired
    case 'time_critical':
      return isActive(row) && row.urgency >= 2
    case 'high_signal':
      return isActive(row) && row.valueDensity >= 2
    case 'low_signal':
      return isActive(row) && isLowSignal(row)
    case 'starred':
      return Boolean(row.starred)
    case 'inbox':
      return isActive(row) && (Boolean(row.silent) || !isLowSignal(row))
    case 'ask':
    case 'diff':
    case 'reminder':
    case 'decision':
    case 'alert':
      return isActive(row) && stackGroupForKind(row.kind) === view
    case 'all':
      return !item.ephemeral
    case 'archived':
      return row.status === 'archived' && !row.ephemeral
    default:
      return false
  }
}

function sortMailboxItems(items: AppNotification[], view: MailboxViewId): AppNotification[] {
  return [...items].sort((a, b) => {
    const left = ensureNotificationClassification(a)
    const right = ensureNotificationClassification(b)

    if (view === 'archived' || view === 'all') {
      const aAt = a.status === 'active' ? a.createdAt : (a.archivedAt ?? a.createdAt)
      const bAt = b.status === 'active' ? b.createdAt : (b.archivedAt ?? b.createdAt)
      if (bAt !== aAt) return bAt - aAt
      return b.createdAt - a.createdAt
    }

    if (view === 'low_signal') {
      return b.createdAt - a.createdAt
    }

    if (right.urgency !== left.urgency) return right.urgency - left.urgency
    if (right.valueDensity !== left.valueDensity) return right.valueDensity - left.valueDensity
    return b.createdAt - a.createdAt
  })
}

export function selectMailboxView(
  items: AppNotification[],
  view: MailboxViewId,
): AppNotification[] {
  const matched = items.filter((item) => matchesMailboxView(item, view))
  return sortMailboxItems(matched, view)
}

export function countMailboxView(
  items: AppNotification[],
  view: MailboxViewId,
  activeOnly: boolean,
): number {
  return items.filter((item) => {
    if (!matchesMailboxView(item, view)) return false
    if (activeOnly) return item.status === 'active'
    return true
  }).length
}

export function mailboxViewsBySection(): Record<MailboxViewSection, MailboxViewDef[]> {
  return {
    attention: MAILBOX_VIEW_ORDER.filter((view) => view.section === 'attention'),
    type: MAILBOX_VIEW_ORDER.filter((view) => view.section === 'type'),
    lifecycle: MAILBOX_VIEW_ORDER.filter((view) => view.section === 'lifecycle'),
  }
}

export function isTypeMailboxView(view: MailboxViewId): view is NotificationStackGroup {
  return TYPE_VIEWS.has(view)
}
