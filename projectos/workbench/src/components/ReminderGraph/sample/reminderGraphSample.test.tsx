import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import ReminderGraphSampleLauncher from './ReminderGraphSampleLauncher'
import {
  applySampleDayMutation,
  applySampleMilestoneStatus,
  buildReminderGraphSampleSnapshot,
} from './reminderGraphSampleData'
import { useReminderGraphSampleStore } from './reminderGraphSampleStore'
import {
  buildSampleChat,
  buildSampleMailbox,
  sampleMailboxCoversViews,
} from './reminderGraphSampleNotification'
import { selectMailboxView } from '../../../notifications/notificationMailboxViews'
import {
  buildMailboxStacks,
  listLowValueDumpIds,
} from '../../../notifications/notificationMailboxStacks'
import { countChatUnread } from '../../../notifications/collaborationDirectory'
import { useNotificationCenterStore } from '../../../state/notificationCenterStore'
import { useCollaborationChatStore } from '../../../state/collaborationChatStore'
import {
  applyReminderGraphSampleSession,
  restoreReminderGraphSampleSession,
} from './reminderGraphSampleSession'

describe('reminderGraphSampleData', () => {
  it('restores the original gate demo items', () => {
    const snapshot = buildReminderGraphSampleSnapshot('gates', '2026-11-05T00:00:00.000Z')
    expect(snapshot.document.items.some((item) => item.id === 'milestone_mvp_acceptance')).toBe(
      true,
    )
    expect(
      snapshot.document.items.some((item) => item.id === 'reminder_marketplace_after_mvp'),
    ).toBe(true)
    expect(snapshot.document.sessions ?? []).toEqual([])
  })

  it('dates the day scenario to the local sample day', () => {
    const snapshot = buildReminderGraphSampleSnapshot('day', '2026-12-22T04:00:00.000Z')
    expect(snapshot.document.sessions?.length).toBe(2)
    expect(snapshot.document.sessions?.[0]?.title).toBe('上午并行开发')
    expect(
      snapshot.document.items.some((item) => item.id === 'reminder_day_parallel_ui'),
    ).toBe(true)
    expect(snapshot.board.cards.length).toBeGreaterThan(0)
    expect(snapshot.board.proposals.some((proposal) => proposal.status === 'pending')).toBe(
      true,
    )
    expect(snapshot.notifications.length).toBeGreaterThan(0)
    expect(snapshot.chat.threads.length).toBeGreaterThan(0)
    expect(snapshot.focusPage).toBe('timeline')
  })

  it('seeds mailbox views and chat threads on every sample snapshot', () => {
    const snapshot = buildReminderGraphSampleSnapshot('day', '2026-12-22T04:00:00.000Z')
    expect(sampleMailboxCoversViews(snapshot.notifications)).toBe(true)
    expect(selectMailboxView(snapshot.notifications, 'needs_action').length).toBeGreaterThan(0)
    expect(selectMailboxView(snapshot.notifications, 'archived').length).toBeGreaterThan(0)
    expect(snapshot.directory.people.some((person) => person.id === 'person_alice')).toBe(true)
    expect(snapshot.chat.messages.length).toBeGreaterThan(0)
    expect(countChatUnread(snapshot.chat.threads)).toBeGreaterThan(0)
    expect(snapshot.chat.mode).toBe('mailbox')
    const stacks = buildMailboxStacks(selectMailboxView(snapshot.notifications, 'all'), 'all')
    expect(stacks.some((entry) => entry.type === 'stack' && entry.family === 'plans.empty')).toBe(
      true,
    )
    expect(listLowValueDumpIds(snapshot.notifications, 'all').length).toBeGreaterThan(0)
  })

  it('opens mailbox and chat scenarios on the notifications page', () => {
    const mailbox = buildReminderGraphSampleSnapshot('mailbox', '2026-12-22T04:00:00.000Z')
    const chat = buildReminderGraphSampleSnapshot('chat', '2026-12-22T04:00:00.000Z')
    expect(mailbox.focusPage).toBe('notifications')
    expect(mailbox.chat.mode).toBe('mailbox')
    expect(chat.focusPage).toBe('notifications')
    expect(chat.chat.mode).toBe('chat')
    expect(chat.chat.activeThreadId).toBeTruthy()
    expect(buildSampleMailbox(Date.parse('2026-12-22T04:00:00.000Z')).length).toBe(
      mailbox.notifications.length,
    )
    expect(buildSampleChat('chat', Date.parse('2026-12-22T04:00:00.000Z')).mode).toBe('chat')
  })

  it('marks overdue gates as due / ready', () => {
    const snapshot = buildReminderGraphSampleSnapshot('overdue', '2026-12-22T04:00:00.000Z')
    const mvp = snapshot.document.items.find((item) => item.id === 'milestone_mvp_acceptance')
    const marketplace = snapshot.document.items.find(
      (item) => item.id === 'reminder_marketplace_after_mvp',
    )
    expect(mvp?.milestoneStatus).toBe('due')
    expect(marketplace?.reminderStatus).toBe('ready')
  })

  it('unparks dependent reminders when the sample milestone is passed', () => {
    const snapshot = buildReminderGraphSampleSnapshot('gates', '2026-11-05T00:00:00.000Z')
    const next = applySampleMilestoneStatus(
      snapshot.document,
      'milestone_mvp_acceptance',
      true,
    )
    expect(
      next.items.find((item) => item.id === 'reminder_marketplace_after_mvp')?.reminderStatus,
    ).toBe('ready')
  })

  it('applies in-memory memo promotion without disk writes', () => {
    const snapshot = buildReminderGraphSampleSnapshot('day', '2026-12-22T04:00:00.000Z')
    const date = snapshot.document.sessions?.[0]?.date ?? '2026-12-22'
    const next = applySampleDayMutation(snapshot.document, {
      op: 'promote_memo',
      memoId: 'memo_demo_scratch',
      date,
      sessionId: 'session_demo_morning',
    })
    expect(next.memos?.find((memo) => memo.id === 'memo_demo_scratch')?.done).toBe(true)
    expect(next.items.some((item) => item.title.includes('工作时段'))).toBe(true)
  })
})

describe('reminderGraphSampleStore', () => {
  it('toggles enable and rebuilds scenario snapshots', () => {
    useReminderGraphSampleStore.getState().disable()
    useReminderGraphSampleStore.getState().enable('gates')
    expect(useReminderGraphSampleStore.getState().enabled).toBe(true)
    expect(useReminderGraphSampleStore.getState().scenario).toBe('gates')

    const epoch = useReminderGraphSampleStore.getState().seedEpoch
    useReminderGraphSampleStore.getState().setScenario('overdue')
    expect(useReminderGraphSampleStore.getState().seedEpoch).toBeGreaterThan(epoch)
    expect(useReminderGraphSampleStore.getState().scenario).toBe('overdue')

    useReminderGraphSampleStore.getState().setScenario('chat')
    expect(useReminderGraphSampleStore.getState().scenario).toBe('chat')
    expect(useReminderGraphSampleStore.getState().snapshot.focusPage).toBe('notifications')

    useReminderGraphSampleStore.getState().disable()
    expect(useReminderGraphSampleStore.getState().enabled).toBe(false)
  })
})

describe('reminderGraphSampleSession', () => {
  it('applies mailbox and chat fixtures, then restores the live stores', () => {
    restoreReminderGraphSampleSession()
    useNotificationCenterStore.setState({ items: [] })
    useCollaborationChatStore.setState({
      mode: 'mailbox',
      threads: [],
      messages: [],
      tasks: [],
      activeThreadId: null,
    })

    const snapshot = buildReminderGraphSampleSnapshot('chat', '2026-12-22T04:00:00.000Z')
    applyReminderGraphSampleSession(snapshot)
    expect(useNotificationCenterStore.getState().items.length).toBe(snapshot.notifications.length)
    expect(useCollaborationChatStore.getState().mode).toBe('chat')
    expect(useCollaborationChatStore.getState().threads.length).toBe(snapshot.chat.threads.length)
    expect(useCollaborationChatStore.getState().activeThreadId).toBe(snapshot.chat.activeThreadId)

    restoreReminderGraphSampleSession()
    expect(useNotificationCenterStore.getState().items).toEqual([])
    expect(useCollaborationChatStore.getState().threads).toEqual([])
    expect(useCollaborationChatStore.getState().mode).toBe('mailbox')
  })
})

describe('ReminderGraphSampleLauncher', () => {
  it('exposes a labelled chrome entry for the restored sample', () => {
    const html = renderToStaticMarkup(<ReminderGraphSampleLauncher compact />)
    expect(html).toContain('data-reminder-graph-sample-launcher')
    expect(html).toContain('Reminder Graph')
  })
})
