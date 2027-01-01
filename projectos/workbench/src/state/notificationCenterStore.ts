import { create } from 'zustand'
import {
  classifyNotification,
  ensureNotificationClassification,
} from '../notifications/classifyNotification'
import {
  NOTIFICATION_CENTER_MAX_ARCHIVED,
  NOTIFICATION_DEV_SAMPLE_RUN_ID,
  NOTIFICATION_INSTANT_AUTO_SHELVE_MS,
  NOTIFICATION_STACK_GROUP_ORDER,
  stackGroupForKind,
  type AppNotification,
  type AppNotificationDestination,
  type NotificationStackGroup,
  type PushAppNotificationInput,
} from '../notifications/notificationCenterTypes'
import { isRepoOpenSilentWindow } from './repoOpenSilentWindow'

const STORAGE_KEY = 'projectos_notification_center_v1'

type AutoDismissAction = 'remove' | 'archive'

type AutoDismissTimer = {
  /** Null while paused / parked (no live timer handle). */
  timeoutId: ReturnType<typeof setTimeout> | null
  remainingMs: number
  fullMs: number
  startedAt: number
  paused: boolean
  action: AutoDismissAction
}

const autoDismissTimers = new Map<string, AutoDismissTimer>()
const hoverPausedIds = new Set<string>()
let swipeHoldActive = false
/** Mac Notification Center open: linger timers hold until the center closes. */
let storageHoldActive = false

function notificationId(): string {
  return `notif_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`
}

function clearAutoDismiss(id: string) {
  const timer = autoDismissTimers.get(id)
  if (timer != null) {
    if (timer.timeoutId != null) clearTimeout(timer.timeoutId)
    autoDismissTimers.delete(id)
  }
}

function fireAutoDismiss(id: string, action: AutoDismissAction) {
  const state = useNotificationCenterStore.getState()
  const stillActive = state.items.some((item) => item.id === id && item.status === 'active')
  if (!stillActive) return
  if (action === 'archive') state.archiveNotification(id)
  else state.removeNotification(id)
}

function armAutoDismiss(
  id: string,
  remainingMs: number,
  action: AutoDismissAction,
  fullMs = remainingMs,
) {
  clearAutoDismiss(id)
  if (remainingMs <= 0) {
    fireAutoDismiss(id, action)
    return
  }
  const startedAt = Date.now()
  // While Notification Center / a swipe hold is active, park the linger — do not fire.
  if (storageHoldActive || swipeHoldActive) {
    autoDismissTimers.set(id, {
      timeoutId: null,
      remainingMs,
      fullMs,
      startedAt,
      paused: true,
      action,
    })
    return
  }
  const timeoutId = setTimeout(() => {
    autoDismissTimers.delete(id)
    fireAutoDismiss(id, action)
  }, remainingMs)
  autoDismissTimers.set(id, {
    timeoutId,
    remainingMs,
    fullMs,
    startedAt,
    paused: false,
    action,
  })
}

function pauseTimer(entry: AutoDismissTimer) {
  if (entry.paused) return
  if (entry.timeoutId != null) clearTimeout(entry.timeoutId)
  entry.timeoutId = null
  const elapsed = Date.now() - entry.startedAt
  entry.remainingMs = Math.max(0, entry.remainingMs - elapsed)
  entry.paused = true
}

/** Swipe on any banner/toast: hold every instant timer and restore full linger. */
export function holdAndResetInstantNotificationTimers() {
  swipeHoldActive = true
  for (const entry of autoDismissTimers.values()) {
    pauseTimer(entry)
    entry.remainingMs = entry.fullMs
  }
}

/** After swipe idle, restart countdowns unless that banner is still hovered. */
export function resumeInstantNotificationTimersAfterSwipe() {
  swipeHoldActive = false
  if (storageHoldActive) return
  for (const [id, entry] of [...autoDismissTimers.entries()]) {
    if (!entry.paused) continue
    if (hoverPausedIds.has(id)) continue
    armAutoDismiss(id, entry.remainingMs, entry.action, entry.fullMs)
  }
}

/** Open Notification Center: hold every linger so messages stay until the user leaves. */
export function holdInstantNotificationTimersForStorage() {
  storageHoldActive = true
  for (const entry of autoDismissTimers.values()) {
    pauseTimer(entry)
  }
}

/** Close Notification Center: resume linger unless swipe/hover still holds it. */
export function resumeInstantNotificationTimersAfterStorage() {
  storageHoldActive = false
  if (swipeHoldActive) return
  for (const [id, entry] of [...autoDismissTimers.entries()]) {
    if (!entry.paused) continue
    if (hoverPausedIds.has(id)) continue
    armAutoDismiss(id, entry.remainingMs, entry.action, entry.fullMs)
  }
}

function isPersistedNotificationRow(value: unknown): value is AppNotification {
  if (!value || typeof value !== 'object') return false
  const row = value as AppNotification
  return (
    typeof row.id === 'string' &&
    typeof row.title === 'string' &&
    typeof row.body === 'string' &&
    (row.status === 'archived' || (row.status === 'active' && row.silent === true)) &&
    !row.ephemeral
  )
}

function persistedNotifications(items: AppNotification[]): AppNotification[] {
  const unread = items
    .filter((item) => item.status === 'active' && item.silent && !item.ephemeral)
    .slice(0, NOTIFICATION_CENTER_MAX_ARCHIVED)
  const archived = items
    .filter((item) => item.status === 'archived' && !item.ephemeral)
    .slice(0, NOTIFICATION_CENTER_MAX_ARCHIVED)
  return [...unread, ...archived]
}

function loadArchived(): AppNotification[] {
  try {
    const raw = localStorage.getItem(STORAGE_KEY)
    if (!raw) return []
    const parsed = JSON.parse(raw) as unknown
    if (!Array.isArray(parsed)) return []
    return persistedNotifications(
      parsed.filter(isPersistedNotificationRow).map(ensureNotificationClassification),
    )
  } catch {
    return []
  }
}

function isDevSampleNotification(item: AppNotification): boolean {
  return item.runIds.includes(NOTIFICATION_DEV_SAMPLE_RUN_ID)
}

function persistArchived(items: AppNotification[]) {
  try {
    // Dev samples must never stick in Notification Center storage across reloads.
    const archived = persistedNotifications(
      items.filter((item) => !isDevSampleNotification(item)),
    )
    localStorage.setItem(STORAGE_KEY, JSON.stringify(archived))
  } catch {
    /* ignore quota / private mode */
  }
}

interface NotificationCenterState {
  items: AppNotification[]
  /** Which typed stacks are vertically expanded (click-only). */
  expandedGroups: Partial<Record<NotificationStackGroup, boolean>>
  /** Mac-style right storage center (shelved messages). */
  storageCenterOpen: boolean
  pushNotification: (input: PushAppNotificationInput) => string
  archiveNotification: (id: string) => void
  archiveActive: () => void
  markAllRead: () => void
  archiveActiveByDestination: (destination: AppNotificationDestination) => void
  archiveActiveByGroup: (group: NotificationStackGroup) => void
  activateNotification: (id: string) => AppNotification | null
  removeNotification: (id: string) => void
  removeNotifications: (ids: string[]) => AppNotification[]
  restoreNotifications: (restored: AppNotification[]) => void
  removeGroup: (group: NotificationStackGroup, status?: 'active' | 'archived' | 'all') => void
  removeArchived: (id: string) => void
  clearArchived: () => void
  setGroupExpanded: (group: NotificationStackGroup, expanded: boolean) => void
  setStorageCenterOpen: (open: boolean) => void
  toggleStorageCenter: () => void
  toggleStarred: (id: string) => void
  /** Pause instant auto-shelve / ephemeral timers while hovered. */
  pauseAutoDismiss: (id: string) => void
  resumeAutoDismiss: (id: string) => void
}

function withArchivedTrim(items: AppNotification[]): AppNotification[] {
  const sortedActive = items
    .filter((item) => item.status === 'active')
    .sort((a, b) => b.createdAt - a.createdAt)
  let silentCount = 0
  const active: AppNotification[] = []
  const overflow: AppNotification[] = []
  for (const item of sortedActive) {
    if (item.silent && ++silentCount > NOTIFICATION_CENTER_MAX_ARCHIVED) {
      overflow.push({ ...item, status: 'archived', archivedAt: item.createdAt })
    } else {
      active.push(item)
    }
  }
  const archived = [...items, ...overflow]
    .filter((item) => item.status === 'archived' && !item.ephemeral)
    .sort((a, b) => (b.archivedAt ?? b.createdAt) - (a.archivedAt ?? a.createdAt))
    .slice(0, NOTIFICATION_CENTER_MAX_ARCHIVED)
  return [...active, ...archived]
}

function pruneExpandedGroups(
  expandedGroups: Partial<Record<NotificationStackGroup, boolean>>,
  items: AppNotification[],
): Partial<Record<NotificationStackGroup, boolean>> {
  const next: Partial<Record<NotificationStackGroup, boolean>> = {}
  for (const group of NOTIFICATION_STACK_GROUP_ORDER) {
    const hasItems = items.some((item) => stackGroupForKind(item.kind) === group)
    if (hasItems && expandedGroups[group]) next[group] = true
  }
  return next
}

export const useNotificationCenterStore = create<NotificationCenterState>((set, get) => ({
  items: loadArchived(),
  expandedGroups: {},
  storageCenterOpen: false,

  pushNotification: (input) => {
    const id = notificationId()
    const now = Date.now()
    const ephemeral = Boolean(input.ephemeral)
    const deliveredViaSystem = Boolean(input.deliveredViaSystem)
    // Central repo-open gate: non-urgent notices go straight to the mailbox.
    const forceSilent =
      !input.urgent && isRepoOpenSilentWindow(now)
    // Ephemeral banners never shelve into Notification Center.
    const silent = (Boolean(input.silent) || forceSilent) && !ephemeral
    const archiveImmediately =
      !ephemeral && !silent && (Boolean(input.archiveImmediately) || deliveredViaSystem)
    const classified = classifyNotification(input, now)
    const next: AppNotification = {
      id,
      kind: input.kind,
      title: input.title,
      body: input.body,
      destination: input.destination ?? 'none',
      runIds: input.runIds ?? [],
      ...(input.decisionId ? { decisionId: input.decisionId } : {}),
      status: archiveImmediately ? 'archived' : 'active',
      createdAt: now,
      ...(archiveImmediately ? { archivedAt: now } : {}),
      ...(deliveredViaSystem ? { deliveredViaSystem: true } : {}),
      ...(ephemeral ? { ephemeral: true } : {}),
      ...(input.visionText ? { visionText: input.visionText } : {}),
      ...(typeof input.autoDismissMs === 'number' ? { autoDismissMs: input.autoDismissMs } : {}),
      actionRequired: classified.actionRequired,
      urgency: classified.urgency,
      valueDensity: classified.valueDensity,
      ...(classified.blocking ? { blocking: true } : {}),
      ...(typeof input.dueAt === 'number' ? { dueAt: input.dueAt } : {}),
      ...(input.starred ? { starred: true } : {}),
      ...(silent ? { silent: true } : {}),
      ...(input.sessionReview ? { sessionReview: input.sessionReview } : {}),
    }
    set((state) => {
      // Replace any prior active ephemeral of the same kind (avoid stacking soft suggests).
      const withoutDupes =
        ephemeral
          ? state.items.filter(
              (item) => !(item.status === 'active' && item.kind === next.kind && item.ephemeral),
            )
          : state.items
      const items = withArchivedTrim([next, ...withoutDupes])
      persistArchived(items)
      const group = stackGroupForKind(next.kind)
      return {
        items,
        // New active item collapses that typed stack so newest sits on top.
        expandedGroups: archiveImmediately || silent
          ? state.expandedGroups
          : { ...state.expandedGroups, [group]: false },
      }
    })
    if (next.status === 'active' && !silent) {
      if (ephemeral && typeof input.autoDismissMs === 'number' && input.autoDismissMs > 0) {
        armAutoDismiss(id, input.autoDismissMs, 'remove')
      } else if (!ephemeral && !archiveImmediately) {
        // Instant banners auto-shelve into the storage center (Mac temporary → NC).
        armAutoDismiss(id, NOTIFICATION_INSTANT_AUTO_SHELVE_MS, 'archive')
      }
    }
    return id
  },

  pauseAutoDismiss: (id) => {
    hoverPausedIds.add(id)
    const entry = autoDismissTimers.get(id)
    if (!entry || entry.paused) return
    pauseTimer(entry)
  },

  resumeAutoDismiss: (id) => {
    hoverPausedIds.delete(id)
    if (swipeHoldActive || storageHoldActive) return
    const entry = autoDismissTimers.get(id)
    if (!entry || !entry.paused) return
    armAutoDismiss(id, entry.remainingMs, entry.action, entry.fullMs)
  },

  setStorageCenterOpen: (open) => {
    if (open) holdInstantNotificationTimersForStorage()
    else resumeInstantNotificationTimersAfterStorage()
    set({
      storageCenterOpen: open,
      // Mac NC opens with stacks collapsed — expand only on click.
      ...(open ? { expandedGroups: {} } : {}),
    })
  },

  toggleStorageCenter: () => {
    const open = !get().storageCenterOpen
    if (open) holdInstantNotificationTimersForStorage()
    else resumeInstantNotificationTimersAfterStorage()
    set({
      storageCenterOpen: open,
      ...(open ? { expandedGroups: {} } : {}),
    })
  },

  archiveNotification: (id) => {
    const current = get().items.find((item) => item.id === id)
    if (current?.ephemeral) {
      get().removeNotification(id)
      return
    }
    set((state) => {
      const now = Date.now()
      const items = withArchivedTrim(
        state.items.map((item) =>
          item.id === id && item.status === 'active'
            ? { ...item, status: 'archived', archivedAt: now }
            : item,
        ),
      )
      persistArchived(items)
      return {
        items,
        expandedGroups: pruneExpandedGroups(state.expandedGroups, items),
      }
    })
  },

  archiveActive: () => {
    set((state) => {
      const now = Date.now()
      const items = withArchivedTrim(
        state.items
          .filter((item) => !(item.status === 'active' && item.ephemeral))
          .map((item) =>
            item.status === 'active' && !item.silent ? { ...item, status: 'archived', archivedAt: now } : item,
          ),
      )
      persistArchived(items)
      return { items, expandedGroups: pruneExpandedGroups(state.expandedGroups, items) }
    })
  },

  markAllRead: () => {
    set((state) => {
      const now = Date.now()
      const items = withArchivedTrim(
        state.items
          .filter((item) => !(item.status === 'active' && item.ephemeral))
          .map((item) =>
            item.status === 'active' ? { ...item, status: 'archived' as const, archivedAt: now } : item,
          ),
      )
      persistArchived(items)
      return { items, expandedGroups: pruneExpandedGroups(state.expandedGroups, items) }
    })
  },

  archiveActiveByDestination: (destination) => {
    set((state) => {
      const now = Date.now()
      const items = withArchivedTrim(
        state.items
          .filter(
            (item) =>
              !(
                item.status === 'active' &&
                item.ephemeral &&
                item.destination === destination
              ),
          )
          .map((item) =>
            item.status === 'active' && !item.silent && item.destination === destination
              ? { ...item, status: 'archived', archivedAt: now }
              : item,
          ),
      )
      persistArchived(items)
      return {
        items,
        expandedGroups: pruneExpandedGroups(state.expandedGroups, items),
      }
    })
  },

  archiveActiveByGroup: (group) => {
    set((state) => {
      const now = Date.now()
      const items = withArchivedTrim(
        state.items
          .filter(
            (item) =>
              !(
                item.status === 'active' &&
                item.ephemeral &&
                stackGroupForKind(item.kind) === group
              ),
          )
          .map((item) =>
            item.status === 'active' && !item.silent && stackGroupForKind(item.kind) === group
              ? { ...item, status: 'archived', archivedAt: now }
              : item,
          ),
      )
      persistArchived(items)
      return {
        items,
        expandedGroups: pruneExpandedGroups(state.expandedGroups, items),
      }
    })
  },

  activateNotification: (id) => {
    const item = get().items.find((entry) => entry.id === id) ?? null
    if (!item) return null
    if (item.status === 'active') {
      if (item.ephemeral) get().removeNotification(id)
      else get().archiveNotification(id)
    }
    return item
  },

  removeNotification: (id) => {
    clearAutoDismiss(id)
    set((state) => {
      const items = withArchivedTrim(state.items.filter((item) => item.id !== id))
      persistArchived(items)
      return {
        items,
        expandedGroups: pruneExpandedGroups(state.expandedGroups, items),
      }
    })
  },

  removeNotifications: (ids) => {
    const idSet = new Set(ids)
    const removed = get().items.filter((item) => idSet.has(item.id))
    for (const item of removed) clearAutoDismiss(item.id)
    set((state) => {
      const items = withArchivedTrim(state.items.filter((item) => !idSet.has(item.id)))
      persistArchived(items)
      return {
        items,
        expandedGroups: pruneExpandedGroups(state.expandedGroups, items),
      }
    })
    return removed
  },

  restoreNotifications: (restored) => {
    if (restored.length === 0) return
    set((state) => {
      const existing = new Set(state.items.map((item) => item.id))
      const incoming = restored.filter((item) => !existing.has(item.id))
      const items = withArchivedTrim([...incoming, ...state.items])
      persistArchived(items)
      return { items }
    })
  },

  removeGroup: (group, status = 'all') => {
    set((state) => {
      const removedIds = state.items
        .filter((item) => {
          if (stackGroupForKind(item.kind) !== group) return false
          if (status === 'all') return true
          return item.status === status
        })
        .map((item) => item.id)
      for (const id of removedIds) clearAutoDismiss(id)
      const items = withArchivedTrim(
        state.items.filter((item) => {
          if (stackGroupForKind(item.kind) !== group) return true
          if (status === 'all') return false
          return item.status !== status
        }),
      )
      persistArchived(items)
      return {
        items,
        expandedGroups: pruneExpandedGroups(state.expandedGroups, items),
      }
    })
  },

  removeArchived: (id) => {
    set((state) => {
      const items = state.items.filter(
        (item) => !(item.id === id && item.status === 'archived'),
      )
      persistArchived(items)
      return { items }
    })
  },

  clearArchived: () => {
    set((state) => {
      const items = state.items.filter((item) => item.status === 'active')
      persistArchived(items)
      return { items }
    })
  },

  setGroupExpanded: (group, expanded) =>
    set((state) => ({
      expandedGroups: { ...state.expandedGroups, [group]: expanded },
    })),

  toggleStarred: (id) => {
    set((state) => {
      const items = withArchivedTrim(
        state.items.map((item) =>
          item.id === id ? { ...item, starred: !item.starred } : item,
        ),
      )
      persistArchived(items)
      return { items }
    })
  },
}))

export function selectActiveNotifications(items: AppNotification[]): AppNotification[] {
  return items
    .filter((item) => item.status === 'active')
    .sort((a, b) => b.createdAt - a.createdAt)
}

export function selectArchivedNotifications(items: AppNotification[]): AppNotification[] {
  return items
    .filter((item) => item.status === 'archived')
    .sort((a, b) => (b.archivedAt ?? b.createdAt) - (a.archivedAt ?? a.createdAt))
}

export function selectGroupActive(
  items: AppNotification[],
  group: NotificationStackGroup,
): AppNotification[] {
  return selectActiveNotifications(items).filter(
    (item) => stackGroupForKind(item.kind) === group,
  )
}

export function selectGroupArchived(
  items: AppNotification[],
  group: NotificationStackGroup,
): AppNotification[] {
  return selectArchivedNotifications(items).filter(
    (item) => stackGroupForKind(item.kind) === group,
  )
}

export type NotificationStackBucket = {
  group: NotificationStackGroup
  active: AppNotification[]
  archived: AppNotification[]
}

export function selectNotificationStacks(items: AppNotification[]): NotificationStackBucket[] {
  return NOTIFICATION_STACK_GROUP_ORDER.map((group) => ({
    group,
    active: selectGroupActive(items, group),
    archived: selectGroupArchived(items, group),
  })).filter((bucket) => bucket.active.length > 0 || bucket.archived.length > 0)
}

/** Gmail-style mailbox: newest first within a typed column (active + archived). */
export function selectGroupMailbox(
  items: AppNotification[],
  group: NotificationStackGroup,
): AppNotification[] {
  return items
    .filter((item) => stackGroupForKind(item.kind) === group)
    .sort((a, b) => {
      const aAt = a.status === 'active' ? a.createdAt : (a.archivedAt ?? a.createdAt)
      const bAt = b.status === 'active' ? b.createdAt : (b.archivedAt ?? b.createdAt)
      if (bAt !== aAt) return bAt - aAt
      return b.createdAt - a.createdAt
    })
}
