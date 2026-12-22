import { describe, expect, it } from 'vitest'
import type { AppNotification } from './notificationCenterTypes'
import {
  buildMailboxStacks,
  listLowValueDumpIds,
  mailboxFamilyKey,
} from './notificationMailboxStacks'

function notif(
  partial: Partial<AppNotification> & Pick<AppNotification, 'id' | 'kind' | 'title'>,
): AppNotification {
  return {
    body: partial.body ?? 'body',
    destination: partial.destination ?? 'none',
    runIds: partial.runIds ?? [],
    status: partial.status ?? 'archived',
    createdAt: partial.createdAt ?? 100,
    archivedAt: partial.archivedAt ?? partial.createdAt ?? 100,
    actionRequired: partial.actionRequired ?? false,
    urgency: partial.urgency ?? 0,
    valueDensity: partial.valueDensity ?? 0,
    ...partial,
  }
}

describe('mailboxFamilyKey', () => {
  it('splits Project OS toasts by body, not the shared title', () => {
    const plans = notif({
      id: 'p1',
      kind: 'toast_info',
      title: 'Project OS',
      body: 'No saved plans in .projectos/plans/',
    })
    const sweep = notif({
      id: 's1',
      kind: 'toast_info',
      title: 'Project OS',
      body: '5 low-value sessions ready to clean — Review the list and keep anything you still need.',
    })
    expect(mailboxFamilyKey(plans)).toBe('plans.empty')
    expect(mailboxFamilyKey(sweep)).toBe('session.sweep')
    expect(mailboxFamilyKey(plans)).not.toBe(mailboxFamilyKey(sweep))
  })

  it('keeps reminder digest and updates in separate families', () => {
    expect(
      mailboxFamilyKey(
        notif({ id: 'd', kind: 'reminder', title: 'Reminder Graph digest', body: '1 ready' }),
      ),
    ).toBe('reminder.digest')
    expect(
      mailboxFamilyKey(
        notif({
          id: 'u',
          kind: 'reminder',
          title: 'Reminder Graph updates',
          body: 'Milestone due: MVP',
        }),
      ),
    ).toBe('reminder.updates')
  })
})

describe('buildMailboxStacks', () => {
  it('collapses repeating families and leaves unique or starred rows alone', () => {
    const items = [
      notif({
        id: 'ask',
        kind: 'agent_ask',
        title: 'Ask',
        status: 'active',
        actionRequired: true,
        blocking: true,
        valueDensity: 3,
        createdAt: 50,
      }),
      notif({
        id: 'star',
        kind: 'toast_info',
        title: 'Project OS',
        body: 'No saved plans in .projectos/plans/',
        starred: true,
        createdAt: 40,
      }),
      notif({
        id: 'p2',
        kind: 'toast_info',
        title: 'Project OS',
        body: 'No saved plans in .projectos/plans/',
        createdAt: 30,
      }),
      notif({
        id: 'p3',
        kind: 'toast_info',
        title: 'Project OS',
        body: 'No saved plans in .projectos/plans/',
        createdAt: 20,
      }),
      notif({
        id: 'once',
        kind: 'agent_diff',
        title: 'Diff ready',
        status: 'active',
        actionRequired: true,
        valueDensity: 3,
        createdAt: 10,
      }),
    ]
    const entries = buildMailboxStacks(items, 'all')
    expect(entries.map((entry) => entry.type)).toEqual(['row', 'row', 'stack', 'row'])
    expect(entries[2]).toMatchObject({ type: 'stack', family: 'plans.empty' })
    if (entries[2]?.type === 'stack') expect(entries[2].items).toHaveLength(2)
  })

  it('does not stack the starred view', () => {
    const items = [
      notif({
        id: 'a',
        kind: 'toast_info',
        title: 'Project OS',
        body: 'No saved plans in .projectos/plans/',
        starred: true,
      }),
      notif({
        id: 'b',
        kind: 'toast_info',
        title: 'Project OS',
        body: 'No saved plans in .projectos/plans/',
        starred: true,
        createdAt: 90,
      }),
    ]
    expect(buildMailboxStacks(items, 'starred').every((entry) => entry.type === 'row')).toBe(true)
  })
})

describe('listLowValueDumpIds', () => {
  it('keeps the newest low-value item of each family and skips high-signal rows', () => {
    const items = [
      notif({
        id: 'plans-new',
        kind: 'toast_info',
        title: 'Project OS',
        body: 'No saved plans in .projectos/plans/',
        valueDensity: 0,
        createdAt: 40,
      }),
      notif({
        id: 'plans-old',
        kind: 'toast_info',
        title: 'Project OS',
        body: 'No saved plans in .projectos/plans/',
        valueDensity: 0,
        createdAt: 10,
      }),
      notif({
        id: 'digest-new',
        kind: 'reminder',
        title: 'Reminder Graph digest',
        body: '1 ready to start',
        valueDensity: 0,
        createdAt: 35,
      }),
      notif({
        id: 'digest-old',
        kind: 'reminder',
        title: 'Reminder Graph digest',
        body: '1 ready to start',
        valueDensity: 0,
        createdAt: 5,
      }),
      notif({
        id: 'updates',
        kind: 'reminder',
        title: 'Reminder Graph updates',
        body: 'Milestone due: MVP',
        actionRequired: true,
        urgency: 2,
        valueDensity: 2,
        status: 'active',
        createdAt: 30,
      }),
      notif({
        id: 'starred-old',
        kind: 'toast_info',
        title: 'Project OS',
        body: 'No saved plans in .projectos/plans/',
        starred: true,
        valueDensity: 0,
        createdAt: 1,
      }),
    ]
    expect(listLowValueDumpIds(items, 'all').sort()).toEqual(['digest-old', 'plans-old'])
  })
})
