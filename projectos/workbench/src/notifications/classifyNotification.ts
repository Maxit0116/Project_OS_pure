import type {
  AppNotification,
  AppNotificationKind,
  NotificationClassification,
  NotificationUrgency,
  NotificationValueDensity,
  PushAppNotificationInput,
} from './notificationCenterTypes'

function looksLikeConflict(title: string, body: string): boolean {
  const hay = `${title} ${body}`.toLowerCase()
  return /\bconflict\b|冲突/.test(hay)
}

function looksLikeMilestonePassed(title: string, body: string): boolean {
  const hay = `${title} ${body}`.toLowerCase()
  return /milestone passed|里程碑已过|已过期/.test(hay)
}

function looksLikeMilestoneDue(title: string, body: string): boolean {
  const hay = `${title} ${body}`.toLowerCase()
  return /milestone due|里程碑到期|即将到期/.test(hay)
}

function looksLikeDigest(title: string, body: string): boolean {
  const hay = `${title} ${body}`.toLowerCase()
  return /\bdigest\b|汇总|摘要/.test(hay)
}

function classifyByKind(
  kind: AppNotificationKind,
  title: string,
  body: string,
): NotificationClassification {
  switch (kind) {
    case 'agent_ask':
      return { actionRequired: true, urgency: 2, valueDensity: 3, blocking: true }
    case 'decision':
      return { actionRequired: true, urgency: 2, valueDensity: 3, blocking: true }
    case 'agent_diff':
      return { actionRequired: true, urgency: 1, valueDensity: 2, blocking: false }
    case 'toast_error':
      return { actionRequired: false, urgency: 3, valueDensity: 2, blocking: false }
    case 'toast_warning':
      return { actionRequired: false, urgency: 2, valueDensity: 1, blocking: false }
    case 'toast_info':
      return { actionRequired: false, urgency: 0, valueDensity: 0, blocking: false }
    case 'first_principles_suggest':
      return { actionRequired: false, urgency: 0, valueDensity: 0, blocking: false }
    case 'reminder': {
      if (looksLikeConflict(title, body)) {
        return { actionRequired: true, urgency: 3, valueDensity: 3, blocking: true }
      }
      if (looksLikeMilestonePassed(title, body)) {
        return { actionRequired: true, urgency: 3, valueDensity: 2, blocking: false }
      }
      if (looksLikeMilestoneDue(title, body)) {
        return { actionRequired: true, urgency: 2, valueDensity: 2, blocking: false }
      }
      if (looksLikeDigest(title, body)) {
        return { actionRequired: false, urgency: 0, valueDensity: 0, blocking: false }
      }
      return { actionRequired: true, urgency: 1, valueDensity: 1, blocking: false }
    }
    default:
      return { actionRequired: false, urgency: 0, valueDensity: 0, blocking: false }
  }
}

function clampUrgency(value: number): NotificationUrgency {
  if (value <= 0) return 0
  if (value === 1) return 1
  if (value === 2) return 2
  return 3
}

function clampDensity(value: number): NotificationValueDensity {
  if (value <= 0) return 0
  if (value === 1) return 1
  if (value === 2) return 2
  return 3
}

/** Derive attention scores for mailbox views. Callers may override any field. */
export function classifyNotification(
  input: Pick<PushAppNotificationInput, 'kind' | 'title' | 'body'> &
    Partial<NotificationClassification> & { dueAt?: number },
  now = Date.now(),
): NotificationClassification {
  const base = classifyByKind(input.kind, input.title, input.body)
  let urgency = input.urgency ?? base.urgency
  let valueDensity = input.valueDensity ?? base.valueDensity
  let actionRequired = input.actionRequired ?? base.actionRequired
  let blocking = input.blocking ?? base.blocking

  if (typeof input.dueAt === 'number') {
    const msLeft = input.dueAt - now
    if (msLeft <= 0) urgency = Math.max(urgency, 3) as NotificationUrgency
    else if (msLeft <= 2 * 60 * 60 * 1000) urgency = Math.max(urgency, 2) as NotificationUrgency
    else if (msLeft <= 24 * 60 * 60 * 1000) urgency = Math.max(urgency, 1) as NotificationUrgency
    actionRequired = true
  }

  return {
    actionRequired,
    urgency: clampUrgency(urgency),
    valueDensity: clampDensity(valueDensity),
    blocking,
  }
}

/** Backfill classification on legacy persisted rows. */
export function ensureNotificationClassification(item: AppNotification): AppNotification {
  if (
    typeof item.actionRequired === 'boolean' &&
    typeof item.urgency === 'number' &&
    typeof item.valueDensity === 'number'
  ) {
    return item
  }
  const classified = classifyNotification(item, item.createdAt)
  return {
    ...item,
    actionRequired: classified.actionRequired,
    urgency: classified.urgency,
    valueDensity: classified.valueDensity,
    ...(classified.blocking ? { blocking: true } : {}),
  }
}
