/**
 * DEV-ONLY mailbox + chat fixtures for the Reminder Graph sample.
 * Delete with `sample/` before shipping.
 */
import {
  NOTIFICATION_DEV_SAMPLE_RUN_ID,
  type AppNotification,
} from '../../../notifications/notificationCenterTypes'
import {
  matchesMailboxView,
  MAILBOX_VIEW_ORDER,
} from '../../../notifications/notificationMailboxViews'
import type {
  ChatContextProfile,
  ChatMessage,
  ChatTaskCard,
  ChatThread,
  CollabAgent,
  CollabChannel,
  CollabDepartment,
  CollabPerson,
  CollabRepo,
  DirectoryLens,
  NotificationCenterMode,
} from '../../../notifications/collaborationChatTypes'
import {
  agentDmThreadId,
  channelThreadId,
  dmThreadId,
  SELF_PERSON_ID,
  workThreadId,
} from '../../../notifications/collaborationDirectory'

export const REMINDER_GRAPH_SAMPLE_NOTIF_ASK = 'sample_notif_ask'
export const REMINDER_GRAPH_SAMPLE_CHANNEL = 'ch_web_general'
export const REMINDER_GRAPH_SAMPLE_SQUAD = 'squad:sample_reminder_graph'

export interface ReminderGraphSampleDirectory {
  people: CollabPerson[]
  agents: CollabAgent[]
  departments: CollabDepartment[]
  repos: CollabRepo[]
  channels: CollabChannel[]
  selfPersonId: string
}

export interface ReminderGraphSampleChat {
  mode: NotificationCenterMode
  lens: DirectoryLens
  threads: ChatThread[]
  messages: ChatMessage[]
  tasks: ChatTaskCard[]
  profiles: Record<string, ChatContextProfile>
  activeThreadId: string | null
}

function hoursAgo(now: number, hours: number): number {
  return now - hours * 60 * 60 * 1000
}

function minutesAgo(now: number, minutes: number): number {
  return now - minutes * 60 * 1000
}

function sampleNote(
  partial: Omit<AppNotification, 'runIds' | 'destination'> & {
    destination?: AppNotification['destination']
  },
): AppNotification {
  return {
    destination: 'none',
    ...partial,
    runIds: [NOTIFICATION_DEV_SAMPLE_RUN_ID],
  }
}

export function buildSampleDirectory(): ReminderGraphSampleDirectory {
  return {
    selfPersonId: SELF_PERSON_ID,
    people: [
      {
        id: SELF_PERSON_ID,
        displayName: 'You',
        roleTags: ['frontend'],
        departmentId: 'dept_platform',
        managerId: 'person_carol',
        githubLogin: 'you',
        isSelf: true,
      },
      {
        id: 'person_carol',
        displayName: 'Carol',
        roleTags: ['manager'],
        departmentId: 'dept_platform',
        githubLogin: 'carol',
      },
      {
        id: 'person_alice',
        displayName: 'Alice',
        roleTags: ['frontend'],
        departmentId: 'dept_platform',
        managerId: 'person_carol',
        githubLogin: 'alice',
      },
      {
        id: 'person_bob',
        displayName: 'Bob',
        roleTags: ['backend'],
        departmentId: 'dept_platform',
        managerId: 'person_carol',
        githubLogin: 'bob',
      },
      {
        id: 'person_dave',
        displayName: 'Dave',
        roleTags: ['frontend'],
        departmentId: 'dept_platform',
        managerId: SELF_PERSON_ID,
        githubLogin: 'dave',
      },
    ],
    departments: [{ id: 'dept_platform', name: 'Platform' }],
    repos: [
      { key: 'acme/app-web', current: true },
      { key: 'acme/api-core' },
    ],
    channels: [
      {
        id: REMINDER_GRAPH_SAMPLE_CHANNEL,
        title: 'general',
        kind: 'general',
        repoKey: 'acme/app-web',
        memberIds: [SELF_PERSON_ID, 'person_alice', 'person_bob', 'person_carol'],
      },
      {
        id: 'ch_api_general',
        title: 'api',
        kind: 'general',
        repoKey: 'acme/api-core',
        memberIds: [SELF_PERSON_ID, 'person_bob'],
      },
      {
        id: 'ch_dept_platform',
        title: 'platform',
        kind: 'dept',
        departmentId: 'dept_platform',
        memberIds: [SELF_PERSON_ID, 'person_alice', 'person_bob', 'person_carol', 'person_dave'],
      },
    ],
    agents: [
      {
        id: 'agent_fe_specialist',
        displayName: 'Frontend Specialist',
        roleLabel: 'Frontend',
        departmentId: 'software_development',
        departmentLabel: 'Software Development',
        responsibilities:
          'Workbench UI, notification mailbox / chat shell, design-token hygiene.',
        boundaries: 'Does not own API contracts or infra deploy.',
        capabilities: 'React · CSS Modules · a11y review',
        taskTypes: 'UI implementation · polish',
        installed: true,
      },
      {
        id: 'agent_be_specialist',
        displayName: 'Backend Specialist',
        roleLabel: 'Backend',
        departmentId: 'software_development',
        departmentLabel: 'Software Development',
        responsibilities: 'Session/API contracts, graph sync endpoints.',
        boundaries: 'Does not change workbench chrome.',
        capabilities: 'HTTP APIs · schema design',
        taskTypes: 'API design · endpoint fixes',
        installed: true,
      },
      {
        id: 'agent_qa_specialist',
        displayName: 'QA Specialist',
        roleLabel: 'QA',
        departmentId: 'quality_infrastructure',
        departmentLabel: 'Quality & Infrastructure',
        responsibilities: 'Acceptance criteria, regression plans.',
        boundaries: 'Does not implement features.',
        capabilities: 'Test plans · edge-case matrices',
        taskTypes: 'Acceptance review · regression plan',
        installed: true,
      },
    ],
  }
}

export function buildSampleMailbox(now = Date.now()): AppNotification[] {
  return [
    sampleNote({
      id: REMINDER_GRAPH_SAMPLE_NOTIF_ASK,
      kind: 'agent_ask',
      title: 'Ask: should Marketplace stay parked behind MVP?',
      body: 'The morning session still waits on MVP acceptance. Confirm whether Capability Marketplace remains deferred.',
      status: 'active',
      createdAt: minutesAgo(now, 18),
      actionRequired: true,
      urgency: 3,
      valueDensity: 3,
      blocking: true,
      dueAt: now + 45 * 60 * 1000,
    }),
    sampleNote({
      id: 'sample_notif_diff',
      kind: 'agent_diff',
      title: 'Diff ready: Reminder Graph day view',
      body: 'Morning parallel work changed the day-plan cards. Review the diff before the afternoon session.',
      status: 'active',
      createdAt: minutesAgo(now, 42),
      actionRequired: true,
      urgency: 2,
      valueDensity: 3,
    }),
    sampleNote({
      id: 'sample_notif_decision',
      kind: 'decision',
      title: 'Decision: keep v1 ship gate manual',
      body: 'v1 推向市场 stays on a git tag binding. Confirm the gate stays manual until acceptance notes land.',
      status: 'active',
      createdAt: hoursAgo(now, 3),
      actionRequired: true,
      urgency: 2,
      valueDensity: 2,
      starred: true,
    }),
    sampleNote({
      id: 'sample_notif_reminder',
      kind: 'reminder',
      title: 'Reminder: day-view task is ready',
      body: '日视图 is ready in the morning session. Marketplace is still parked.',
      status: 'active',
      createdAt: hoursAgo(now, 5),
      actionRequired: false,
      urgency: 1,
      valueDensity: 2,
    }),
    sampleNote({
      id: 'sample_notif_alert',
      kind: 'toast_warning',
      title: 'Alert: sample Sync does not read PRD',
      body: 'Reminder Graph sample mode resets local fixtures. Real timeline.json is left untouched.',
      status: 'active',
      createdAt: hoursAgo(now, 6),
      actionRequired: false,
      urgency: 2,
      valueDensity: 2,
      deliveredViaSystem: true,
    }),
    sampleNote({
      id: 'sample_notif_low',
      kind: 'toast_info',
      title: 'Memo scratch is still open',
      body: 'A leftover day-plan memo can wait until the afternoon pass.',
      status: 'active',
      createdAt: hoursAgo(now, 8),
      actionRequired: false,
      urgency: 0,
      valueDensity: 1,
    }),
    sampleNote({
      id: 'sample_notif_plans_1',
      kind: 'toast_info',
      title: 'Project OS',
      body: 'No saved plans in .projectos/plans/',
      status: 'archived',
      createdAt: minutesAgo(now, 12),
      archivedAt: minutesAgo(now, 12),
      actionRequired: false,
      urgency: 0,
      valueDensity: 0,
    }),
    sampleNote({
      id: 'sample_notif_plans_2',
      kind: 'toast_info',
      title: 'Project OS',
      body: 'No saved plans in .projectos/plans/',
      status: 'archived',
      createdAt: minutesAgo(now, 14),
      archivedAt: minutesAgo(now, 14),
      actionRequired: false,
      urgency: 0,
      valueDensity: 0,
    }),
    sampleNote({
      id: 'sample_notif_plans_3',
      kind: 'toast_info',
      title: 'Project OS',
      body: 'No saved plans in .projectos/plans/',
      status: 'archived',
      createdAt: hoursAgo(now, 26),
      archivedAt: hoursAgo(now, 26),
      actionRequired: false,
      urgency: 0,
      valueDensity: 0,
    }),
    sampleNote({
      id: 'sample_notif_sweep_1',
      kind: 'toast_info',
      title: 'Project OS',
      body: '5 low-value sessions ready to clean — Review the list and keep anything you still need.',
      status: 'archived',
      createdAt: hoursAgo(now, 2),
      archivedAt: hoursAgo(now, 2),
      actionRequired: false,
      urgency: 0,
      valueDensity: 0,
    }),
    sampleNote({
      id: 'sample_notif_sweep_2',
      kind: 'toast_info',
      title: 'Project OS',
      body: '5 low-value sessions ready to clean — Review the list and keep anything you still need.',
      status: 'archived',
      createdAt: hoursAgo(now, 27),
      archivedAt: hoursAgo(now, 27),
      actionRequired: false,
      urgency: 0,
      valueDensity: 0,
    }),
    sampleNote({
      id: 'sample_notif_digest_1',
      kind: 'reminder',
      title: 'Reminder Graph digest',
      body: '1 ready to start, 1 milestone(s) due: Reminder Graph 日视图 / 工作时段 · MVP 验收',
      status: 'archived',
      createdAt: hoursAgo(now, 4),
      archivedAt: hoursAgo(now, 4),
      actionRequired: false,
      urgency: 0,
      valueDensity: 0,
    }),
    sampleNote({
      id: 'sample_notif_digest_2',
      kind: 'reminder',
      title: 'Reminder Graph digest',
      body: '1 ready to start, 1 milestone(s) due: Reminder Graph 日视图 / 工作时段 · MVP 验收',
      status: 'archived',
      createdAt: hoursAgo(now, 28),
      archivedAt: hoursAgo(now, 28),
      actionRequired: false,
      urgency: 0,
      valueDensity: 0,
    }),
    sampleNote({
      id: 'sample_notif_updates_1',
      kind: 'reminder',
      title: 'Reminder Graph updates',
      body: 'Milestone due: MVP 验收 · Ready to start: Reminder Graph 日视图 / 工作时段',
      status: 'archived',
      createdAt: hoursAgo(now, 4),
      archivedAt: hoursAgo(now, 4),
      actionRequired: true,
      urgency: 2,
      valueDensity: 2,
    }),
    sampleNote({
      id: 'sample_notif_updates_2',
      kind: 'reminder',
      title: 'Reminder Graph updates',
      body: 'Milestone due: MVP 验收 · Ready to start: Reminder Graph 日视图 / 工作时段',
      status: 'archived',
      createdAt: hoursAgo(now, 28),
      archivedAt: hoursAgo(now, 28),
      actionRequired: true,
      urgency: 2,
      valueDensity: 2,
    }),
    sampleNote({
      id: 'sample_notif_archived',
      kind: 'agent_ask',
      title: 'Archived: first-principles prompt from yesterday',
      body: 'Shelved after the overlay review. Kept so All mail / Archived have a row.',
      status: 'archived',
      createdAt: hoursAgo(now, 26),
      archivedAt: hoursAgo(now, 20),
      actionRequired: false,
      urgency: 0,
      valueDensity: 1,
      starred: true,
    }),
  ]
}

export function buildSampleChat(
  mode: NotificationCenterMode,
  now = Date.now(),
): ReminderGraphSampleChat {
  const generalId = channelThreadId(REMINDER_GRAPH_SAMPLE_CHANNEL)
  const aliceId = dmThreadId('person_alice')
  const agentId = agentDmThreadId('agent_fe_specialist')
  const workId = workThreadId(REMINDER_GRAPH_SAMPLE_NOTIF_ASK)
  const squadId = REMINDER_GRAPH_SAMPLE_SQUAD
  const pinId = 'sample_msg_general_pin'

  const threads: ChatThread[] = [
    {
      id: generalId,
      kind: 'channel',
      title: 'general',
      channelId: REMINDER_GRAPH_SAMPLE_CHANNEL,
      repoKey: 'acme/app-web',
      memberIds: [SELF_PERSON_ID, 'person_alice', 'person_bob', 'person_carol'],
      pinnedMessageId: pinId,
      unread: 0,
      updatedAt: minutesAgo(now, 12),
    },
    {
      id: aliceId,
      kind: 'dm',
      title: 'Alice',
      personId: 'person_alice',
      memberIds: [SELF_PERSON_ID, 'person_alice'],
      unread: 2,
      updatedAt: minutesAgo(now, 8),
    },
    {
      id: agentId,
      kind: 'dm',
      title: 'Frontend Specialist',
      agentId: 'agent_fe_specialist',
      memberIds: [SELF_PERSON_ID, 'agent_fe_specialist'],
      unread: 1,
      updatedAt: minutesAgo(now, 20),
    },
    {
      id: workId,
      kind: 'work',
      title: 'Ask: should Marketplace stay parked behind MVP?',
      notificationId: REMINDER_GRAPH_SAMPLE_NOTIF_ASK,
      memberIds: [SELF_PERSON_ID, 'person_alice', 'person_bob'],
      unread: 0,
      updatedAt: minutesAgo(now, 16),
    },
    {
      id: squadId,
      kind: 'squad',
      title: 'Reminder Graph squad',
      memberIds: [SELF_PERSON_ID, 'person_alice', 'agent_fe_specialist', 'agent_qa_specialist'],
      squad: {
        goal: 'Ship the mailbox / chat sample without writing timeline.json.',
        memberIds: [SELF_PERSON_ID, 'person_alice', 'agent_fe_specialist', 'agent_qa_specialist'],
        linkedRepoKey: 'acme/app-web',
      },
      unread: 0,
      updatedAt: minutesAgo(now, 30),
    },
  ]

  const messages: ChatMessage[] = [
    {
      id: pinId,
      threadId: generalId,
      authorId: 'person_carol',
      body: 'Pin: MVP acceptance is still the gate. Marketplace stays parked until it passes.',
      createdAt: hoursAgo(now, 4),
      kind: 'text',
    },
    {
      id: 'sample_msg_general_alice',
      threadId: generalId,
      authorId: 'person_alice',
      body: 'Mailbox sample now has Ask / Diff / Decision rows. I will walk the Chat tab next.',
      createdAt: minutesAgo(now, 40),
      kind: 'text',
      reactions: { '👍': [SELF_PERSON_ID, 'person_bob'] },
    },
    {
      id: 'sample_msg_general_you',
      threadId: generalId,
      authorId: SELF_PERSON_ID,
      body: '@agent_fe_specialist can you check the notification mailbox empty states after this sample lands?',
      createdAt: minutesAgo(now, 22),
      kind: 'text',
      status: 'sent',
    },
    {
      id: 'sample_msg_general_github',
      threadId: generalId,
      authorId: 'github',
      body: 'Reminder Graph sample: mailbox + chat fixtures',
      createdAt: minutesAgo(now, 12),
      kind: 'github_event',
      githubEvent: {
        type: 'pr_opened',
        repo: 'acme/app-web',
        number: 48,
        title: 'Reminder Graph sample: mailbox + chat fixtures',
        actor: 'alice',
      },
    },
    {
      id: 'sample_msg_alice_1',
      threadId: aliceId,
      authorId: 'person_alice',
      body: 'Can you open Chat mode and check the unread divider on this DM?',
      createdAt: minutesAgo(now, 10),
      kind: 'text',
    },
    {
      id: 'sample_msg_alice_2',
      threadId: aliceId,
      authorId: 'person_alice',
      body: 'Also the context rail should show Platform / reports to Carol.',
      createdAt: minutesAgo(now, 8),
      kind: 'text',
    },
    {
      id: 'sample_msg_agent_1',
      threadId: agentId,
      authorId: 'agent_fe_specialist',
      body: 'Mailbox rows are classified. Chat mode still needs a populated directory so Repo / Org / Role lenses are not empty.',
      createdAt: minutesAgo(now, 20),
      kind: 'text',
    },
    {
      id: 'sample_msg_work_sys',
      threadId: workId,
      authorId: 'system',
      body: 'The morning session still waits on MVP acceptance. Confirm whether Capability Marketplace remains deferred.',
      cardTitle: 'Ask: should Marketplace stay parked behind MVP?',
      createdAt: minutesAgo(now, 18),
      kind: 'system',
    },
    {
      id: 'sample_msg_work_bob',
      threadId: workId,
      authorId: 'person_bob',
      body: 'Keep it parked. The sample should show this work thread under From mailbox.',
      createdAt: minutesAgo(now, 16),
      kind: 'text',
      replyToId: 'sample_msg_work_sys',
    },
    {
      id: 'sample_msg_squad_task',
      threadId: squadId,
      authorId: 'system',
      body: 'Assigned to Frontend Specialist. Sample task stays in memory.',
      cardTitle: 'Cover mailbox + chat sample',
      taskId: 'sample_task_mailbox_chat',
      createdAt: minutesAgo(now, 30),
      kind: 'task_card',
    },
  ]

  const tasks: ChatTaskCard[] = [
    {
      id: 'sample_task_mailbox_chat',
      threadId: squadId,
      title: 'Cover mailbox + chat sample',
      body: 'Seed Notification mailbox views and Chat mode threads for the Reminder Graph DEV sample.',
      assigneeId: 'agent_fe_specialist',
      status: 'running',
      createdAt: minutesAgo(now, 30),
      updatedAt: minutesAgo(now, 30),
    },
  ]

  return {
    mode,
    lens: 'repo',
    threads,
    messages,
    tasks,
    profiles: {},
    activeThreadId: mode === 'chat' ? generalId : null,
  }
}

export function sampleMailboxCoversViews(items: AppNotification[]): boolean {
  return MAILBOX_VIEW_ORDER.every((view) =>
    items.some((item) => matchesMailboxView(item, view.id)),
  )
}

export function sampleChatAgentReply(locale: string): string {
  if (locale === 'zh') {
    return '这是 Reminder Graph 聊天示例。消息只留在内存里，不会写入工作区的 collaboration chat。'
  }
  return 'This is the Reminder Graph chat sample. Replies stay in memory and do not write the workspace collaboration chat.'
}
