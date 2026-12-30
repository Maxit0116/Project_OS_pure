import { describe, expect, it } from 'vitest'
import { classifyNotification, ensureNotificationClassification } from './classifyNotification'
import type { AppNotification } from './notificationCenterTypes'

describe('classifyNotification', () => {
  it('marks asks and decisions as high-value blocking actions', () => {
    expect(classifyNotification({ kind: 'agent_ask', title: 'Q', body: 'need input' })).toEqual({
      actionRequired: true,
      urgency: 2,
      valueDensity: 3,
      blocking: true,
    })
    expect(classifyNotification({ kind: 'decision', title: 'D', body: 'pick one' })).toEqual({
      actionRequired: true,
      urgency: 2,
      valueDensity: 3,
      blocking: true,
    })
  })

  it('classifies reminder conflicts as time-critical', () => {
    expect(
      classifyNotification({
        kind: 'reminder',
        title: 'Reminder conflict',
        body: 'Conflict on: Ship',
      }),
    ).toMatchObject({
      actionRequired: true,
      urgency: 3,
      valueDensity: 3,
      blocking: true,
    })
  })

  it('treats toast info and digests as low signal', () => {
    expect(classifyNotification({ kind: 'toast_info', title: 'FYI', body: 'ok' })).toMatchObject({
      actionRequired: false,
      urgency: 0,
      valueDensity: 0,
    })
    expect(
      classifyNotification({
        kind: 'reminder',
        title: 'Reminder Graph digest',
        body: '3 updates',
      }),
    ).toMatchObject({
      actionRequired: false,
      valueDensity: 0,
    })
  })

  it('raises urgency when dueAt is past', () => {
    const now = 1_000_000
    expect(
      classifyNotification(
        {
          kind: 'reminder',
          title: 'Reminder ready',
          body: 'soon',
          dueAt: now - 1,
        },
        now,
      ).urgency,
    ).toBe(3)
  })

  it('backfills legacy notifications without classification fields', () => {
    const legacy = {
      id: 'n1',
      kind: 'agent_diff',
      title: 'Ready',
      body: 'Review',
      destination: 'diff',
      runIds: [],
      status: 'archived',
      createdAt: 10,
    } as AppNotification
    const next = ensureNotificationClassification(legacy)
    expect(next.actionRequired).toBe(true)
    expect(next.valueDensity).toBe(2)
  })
})
