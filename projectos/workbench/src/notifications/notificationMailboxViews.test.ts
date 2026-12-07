import { describe, expect, it } from 'vitest'
import type { AppNotification } from './notificationCenterTypes'
import { selectMailboxView } from './notificationMailboxViews'

function notif(partial: Partial<AppNotification> & Pick<AppNotification, 'id' | 'kind' | 'title'>): AppNotification {
  return {
    body: partial.body ?? 'body',
    destination: partial.destination ?? 'none',
    runIds: partial.runIds ?? [],
    status: partial.status ?? 'active',
    createdAt: partial.createdAt ?? 100,
    actionRequired: partial.actionRequired ?? false,
    urgency: partial.urgency ?? 0,
    valueDensity: partial.valueDensity ?? 0,
    ...partial,
  }
}

describe('selectMailboxView', () => {
  const items: AppNotification[] = [
    notif({
      id: 'ask',
      kind: 'agent_ask',
      title: 'Ask',
      actionRequired: true,
      urgency: 2,
      valueDensity: 3,
      blocking: true,
      createdAt: 30,
    }),
    notif({
      id: 'info',
      kind: 'toast_info',
      title: 'Info',
      actionRequired: false,
      urgency: 0,
      valueDensity: 0,
      createdAt: 40,
    }),
    notif({
      id: 'due',
      kind: 'reminder',
      title: 'Due',
      actionRequired: true,
      urgency: 3,
      valueDensity: 2,
      createdAt: 20,
    }),
    notif({
      id: 'star',
      kind: 'toast_warning',
      title: 'Starred warn',
      actionRequired: false,
      urgency: 2,
      valueDensity: 1,
      starred: true,
      createdAt: 10,
      status: 'archived',
      archivedAt: 50,
    }),
  ]

  it('routes actionable items into Needs action sorted by urgency', () => {
    expect(selectMailboxView(items, 'needs_action').map((item) => item.id)).toEqual(['due', 'ask'])
  })

  it('keeps low-signal noise out of Inbox', () => {
    expect(selectMailboxView(items, 'inbox').map((item) => item.id)).toEqual(['due', 'ask'])
    expect(selectMailboxView(items, 'low_signal').map((item) => item.id)).toEqual(['info'])
  })

  it('surfaces starred across lifecycle states', () => {
    expect(selectMailboxView(items, 'starred').map((item) => item.id)).toEqual(['star'])
  })

  it('filters type folders to active items only', () => {
    expect(selectMailboxView(items, 'alert').map((item) => item.id)).toEqual(['info'])
  })
})
