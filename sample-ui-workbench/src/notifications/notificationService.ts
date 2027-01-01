import { createId } from '../lib/ids'
import type {
  CustomerNotification,
  NotificationChannel,
  NotificationKind,
} from './notificationTypes'

const inbox = new Map<string, CustomerNotification[]>()

export function enqueueNotification(input: {
  customerId: string
  kind: NotificationKind
  channel: NotificationChannel
  title: string
  body: string
  createdAt?: string
}): CustomerNotification {
  const note: CustomerNotification = {
    id: createId('ntf'),
    customerId: input.customerId,
    kind: input.kind,
    channel: input.channel,
    title: input.title,
    body: input.body,
    createdAt: input.createdAt ?? new Date().toISOString(),
  }
  const list = inbox.get(input.customerId) ?? []
  list.unshift(note)
  inbox.set(input.customerId, list)
  return note
}

export function listNotifications(customerId: string): CustomerNotification[] {
  return inbox.get(customerId) ?? []
}

export function markRead(customerId: string, notificationId: string, readAt = new Date().toISOString()): void {
  const list = inbox.get(customerId)
  if (!list) return
  const next = list.map((n) => (n.id === notificationId ? { ...n, readAt } : n))
  inbox.set(customerId, next)
}
