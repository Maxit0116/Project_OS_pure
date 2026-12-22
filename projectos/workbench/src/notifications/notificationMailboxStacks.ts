import { ensureNotificationClassification } from './classifyNotification'
import type { AppNotification } from './notificationCenterTypes'
import {
  matchesMailboxView,
  type MailboxViewId,
} from './notificationMailboxViews'

export type MailboxListEntry =
  | { type: 'row'; item: AppNotification }
  | { type: 'stack'; family: string; items: AppNotification[] }

function haystack(item: AppNotification): string {
  return `${item.title} ${item.body}`.toLowerCase()
}

function itemTime(item: AppNotification): number {
  return item.status === 'active' ? item.createdAt : (item.archivedAt ?? item.createdAt)
}

function normalizeFamilyText(text: string): string {
  return text
    .toLowerCase()
    .replace(/\d+/g, '#')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 96)
}

/** Stable family for repeating mailbox noise from the same product function. */
export function mailboxFamilyKey(item: AppNotification): string {
  const hay = haystack(item)
  if (/no saved plans|暂无已保存计划/.test(hay)) return 'plans.empty'
  if (/low-value sessions ready to clean|低价值会话可清理/.test(hay)) return 'session.sweep'
  if (/session groups? ready to tidy|同功能会话可整理/.test(hay)) return 'session.tidy'
  if (/reminder graph digest/.test(hay)) return 'reminder.digest'
  if (/reminder graph updates/.test(hay)) return 'reminder.updates'
  if (/^review digest from\b/.test(item.title.toLowerCase())) return 'board.digest'

  const source =
    item.kind.startsWith('toast_') || item.title === 'Project OS' ? item.body : item.title
  return `${item.kind}:${normalizeFamilyText(source || item.body || item.title)}`
}

export function isMailboxLowValueDisposable(item: AppNotification): boolean {
  const row = ensureNotificationClassification(item)
  if (row.ephemeral || row.starred || row.blocking || row.actionRequired) return false
  return row.valueDensity <= 1
}

function staysUnstacked(item: AppNotification, view: MailboxViewId): boolean {
  if (view === 'starred') return true
  if (item.starred) return true
  return Boolean(item.blocking && item.actionRequired && item.status === 'active')
}

export function buildMailboxStacks(
  items: AppNotification[],
  view: MailboxViewId,
): MailboxListEntry[] {
  if (view === 'starred') {
    return items.map((item) => ({ type: 'row' as const, item }))
  }

  const groups = new Map<string, AppNotification[]>()
  const order: string[] = []
  const pinned: AppNotification[] = []

  for (const item of items) {
    if (staysUnstacked(item, view)) {
      pinned.push(item)
      continue
    }
    const family = mailboxFamilyKey(item)
    const bucket = groups.get(family)
    if (bucket) bucket.push(item)
    else {
      groups.set(family, [item])
      order.push(family)
    }
  }

  const entries: MailboxListEntry[] = []
  const pinnedIds = new Set(pinned.map((item) => item.id))
  const emittedFamilies = new Set<string>()

  for (const item of items) {
    if (pinnedIds.has(item.id)) {
      entries.push({ type: 'row', item })
      continue
    }
    const family = mailboxFamilyKey(item)
    if (emittedFamilies.has(family)) continue
    emittedFamilies.add(family)
    const bucket = groups.get(family) ?? [item]
    if (bucket.length >= 2) entries.push({ type: 'stack', family, items: bucket })
    else entries.push({ type: 'row', item: bucket[0]! })
  }

  return entries
}

/** Low-value repeats in the current view, keeping the newest item of each family. */
export function listLowValueDumpIds(
  items: AppNotification[],
  view: MailboxViewId,
): string[] {
  const disposable = items.filter(
    (item) => matchesMailboxView(item, view) && isMailboxLowValueDisposable(item),
  )
  const newestByFamily = new Map<string, AppNotification>()
  for (const item of disposable) {
    const family = mailboxFamilyKey(item)
    const current = newestByFamily.get(family)
    if (!current || itemTime(item) > itemTime(current)) newestByFamily.set(family, item)
  }
  const keep = new Set([...newestByFamily.values()].map((item) => item.id))
  return disposable.filter((item) => !keep.has(item.id)).map((item) => item.id)
}

export function mailboxStackHasUnread(items: AppNotification[]): boolean {
  return items.some((item) => item.status === 'active')
}

export function mailboxStackHasUrgent(items: AppNotification[]): boolean {
  return items.some((item) => ensureNotificationClassification(item).urgency >= 2)
}

export function mailboxStackHasHighSignal(items: AppNotification[]): boolean {
  return items.some((item) => ensureNotificationClassification(item).valueDensity >= 2)
}
