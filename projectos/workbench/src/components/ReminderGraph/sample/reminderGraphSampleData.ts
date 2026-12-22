/**
 * DEV-ONLY Reminder Graph sample fixtures.
 * Delete this module (and the sample toolbar/store wiring) before shipping.
 *
 * Restores the original built-in demo timeline (MVP gate, deferred Marketplace,
 * v1 ship) plus the later day-plan sessions, so the overlay can be previewed
 * without writing `.projectos/timeline.json`.
 */
import {
  createReminderItemId,
  emptyTeamBoardDocument,
  type ReminderDayMutation,
  type ReminderMemo,
  type ReminderSourceExcerptResult,
  type ReminderTimelineDocument,
  type ReminderTimelineItem,
  type ReminderWorkSession,
  type TeamBoardDocument,
} from '@contracts/index'
import type { AppNotification } from '../../../notifications/notificationCenterTypes'
import {
  buildSampleChat,
  buildSampleDirectory,
  buildSampleMailbox,
  type ReminderGraphSampleChat,
  type ReminderGraphSampleDirectory,
} from './reminderGraphSampleNotification'

export const REMINDER_GRAPH_SAMPLE_MARK = 'dev-reminder-graph-sample'

export type ReminderGraphSampleScenario = 'day' | 'gates' | 'overdue' | 'mailbox' | 'chat'

export const REMINDER_GRAPH_SAMPLE_SCENARIOS: ReminderGraphSampleScenario[] = [
  'day',
  'gates',
  'overdue',
  'mailbox',
  'chat',
]

export interface ReminderGraphSampleSnapshot {
  scenario: ReminderGraphSampleScenario
  document: ReminderTimelineDocument
  board: TeamBoardDocument
  notifications: AppNotification[]
  directory: ReminderGraphSampleDirectory
  chat: ReminderGraphSampleChat
  focusPage: 'timeline' | 'notifications'
}

function localDateKey(date = new Date()): string {
  const y = date.getFullYear()
  const m = String(date.getMonth() + 1).padStart(2, '0')
  const d = String(date.getDate()).padStart(2, '0')
  return `${y}-${m}-${d}`
}

function shiftDateKey(dateKey: string, deltaDays: number): string {
  const [y, m, d] = dateKey.split('-').map(Number)
  const next = new Date(y ?? 1970, (m ?? 1) - 1, (d ?? 1) + deltaDays)
  return localDateKey(next)
}

function stampItem(
  item: ReminderTimelineItem,
  nowIso: string,
): ReminderTimelineItem {
  return {
    ...item,
    checklist: item.checklist ?? [],
    dependsOn: item.dependsOn ?? [],
    sourceRefs: item.sourceRefs ?? [],
    supersededSources: item.supersededSources ?? [],
    userPinned: item.userPinned ?? false,
    locked: item.locked ?? false,
    featureIds: item.featureIds ?? [],
    createdAt: item.createdAt ?? nowIso,
    updatedAt: item.updatedAt ?? nowIso,
  }
}

function baseDocument(
  nowIso: string,
  partial: Pick<ReminderTimelineDocument, 'items'> &
    Partial<ReminderTimelineDocument>,
): ReminderTimelineDocument {
  return {
    version: 1,
    composerMode: 'ask',
    lastSyncedAt: nowIso,
    lastSyncChangelog: [
      {
        at: nowIso,
        message: 'Demo timeline seeded for Reminder Graph',
      },
    ],
    pendingEditOffer: null,
    sessions: [],
    memos: [],
    ...partial,
    items: partial.items.map((item) => stampItem(item, nowIso)),
  }
}

function originalGateItems(nowIso: string): ReminderTimelineItem[] {
  const mvpId = 'milestone_mvp_acceptance'
  const v1Id = 'milestone_v1_ship'
  return [
    {
      id: mvpId,
      kind: 'milestone',
      title: 'MVP 验收',
      summary: 'All MVP-stage features accepted',
      checklist: [],
      phaseIndex: 10,
      manualOrder: 0,
      milestoneStatus: 'upcoming',
      dependsOn: [],
      binding: { type: 'manual' },
      sourceRefs: [
        {
          path: 'docs/features/Reminder-Graph-Dev-Plan.md',
          heading: '锁定决策',
          excerpt: 'MVP 验收后再开发的延后事项…',
          updatedAt: nowIso,
        },
      ],
      supersededSources: [],
      userPinned: false,
      locked: false,
      featureIds: [],
      createdAt: nowIso,
      updatedAt: nowIso,
    },
    {
      id: 'reminder_marketplace_after_mvp',
      kind: 'reminder',
      title: 'Capability Marketplace 在全部 MVP 验收后开发',
      summary: 'Deferred until MVP acceptance gate passes',
      checklist: [
        { id: 'c1', text: '核对延期约束措辞', done: false },
        { id: 'c2', text: '确认依赖 MVP 门闩', done: true },
      ],
      phaseIndex: 11,
      manualOrder: 0,
      reminderStatus: 'parked',
      dependsOn: [mvpId],
      sourceRefs: [
        {
          path: 'docs/features/Capability-Marketplace-Dev-Plan.md',
          heading: '非目标',
          excerpt: '…在 MVP 验收之后再进行…',
          updatedAt: nowIso,
        },
      ],
      supersededSources: [],
      userPinned: false,
      locked: false,
      featureIds: [],
      createdAt: nowIso,
      updatedAt: nowIso,
    },
    {
      id: v1Id,
      kind: 'milestone',
      title: 'v1 推向市场',
      summary: 'Public v1 ship gate',
      checklist: [],
      phaseIndex: 20,
      manualOrder: 0,
      targetDate: null,
      milestoneStatus: 'upcoming',
      dependsOn: [],
      binding: { type: 'git_tag', tagPattern: 'v1.*' },
      sourceRefs: [],
      supersededSources: [],
      userPinned: false,
      locked: false,
      featureIds: [],
      createdAt: nowIso,
      updatedAt: nowIso,
    },
    {
      id: 'reminder_hard_gate_agents',
      kind: 'reminder',
      title: 'Agent hard-gate 未到点功能（Stretch）',
      summary: 'After Reminder Graph MVP + context injection',
      checklist: [],
      phaseIndex: 21,
      manualOrder: 0,
      reminderStatus: 'parked',
      dependsOn: [v1Id],
      sourceRefs: [
        {
          path: 'docs/features/Reminder-Graph-Dev-Plan.md',
          heading: '非目标',
          excerpt: '自动阻止 coding agent…属后期',
          updatedAt: nowIso,
        },
      ],
      supersededSources: [],
      userPinned: false,
      locked: false,
      featureIds: [],
      createdAt: nowIso,
      updatedAt: nowIso,
    },
  ]
}

function buildDayDocument(nowIso: string, today: string): ReminderTimelineDocument {
  const morningSessionId = 'session_demo_morning'
  const afternoonSessionId = 'session_demo_afternoon'
  const items = originalGateItems(nowIso).map((item) => {
    if (item.id === 'milestone_mvp_acceptance') {
      return { ...item, targetDate: today, scheduledDate: today }
    }
    if (item.id === 'reminder_marketplace_after_mvp') {
      return { ...item, sessionId: morningSessionId, scheduledDate: today }
    }
    return item
  })
  items.push({
    id: 'reminder_day_parallel_ui',
    kind: 'reminder',
    title: 'Reminder Graph 日视图 / 工作时段',
    summary: 'Calendar + sessions + memo + detail drill',
    checklist: [
      { id: 'd1', text: '左侧日历选日', done: true },
      { id: 'd2', text: '时段内并行任务', done: false },
      { id: 'd3', text: '详情 Markdown preview', done: false },
    ],
    phaseIndex: 12,
    manualOrder: 1,
    reminderStatus: 'ready',
    dependsOn: [],
    sessionId: morningSessionId,
    scheduledDate: today,
    sourceRefs: [
      {
        path: 'docs/features/Reminder-Graph-Dev-Plan.md',
        heading: 'UI / UX',
        excerpt: '纵向 Timeline + Composer…',
        updatedAt: nowIso,
      },
    ],
    supersededSources: [],
    userPinned: true,
    locked: false,
    featureIds: [],
    createdAt: nowIso,
    updatedAt: nowIso,
  })
  items.push({
    id: 'reminder_afternoon_review',
    kind: 'reminder',
    title: '下午核对 Team Board digest',
    summary: 'Review pending digest proposals before evening standup',
    checklist: [],
    phaseIndex: 13,
    manualOrder: 0,
    reminderStatus: 'ready',
    dependsOn: [],
    sessionId: afternoonSessionId,
    scheduledDate: today,
    sourceRefs: [],
    supersededSources: [],
    userPinned: false,
    locked: false,
    featureIds: [],
    createdAt: nowIso,
    updatedAt: nowIso,
  })
  return baseDocument(nowIso, {
    items,
    sessions: [
      {
        id: morningSessionId,
        date: today,
        startTime: '09:00',
        endTime: '12:00',
        title: '上午并行开发',
        createdAt: nowIso,
        updatedAt: nowIso,
      },
      {
        id: afternoonSessionId,
        date: today,
        startTime: '14:00',
        endTime: '18:00',
        title: '下午并行开发',
        createdAt: nowIso,
        updatedAt: nowIso,
      },
    ],
    memos: [
      {
        id: 'memo_demo_scratch',
        text: '试一下把 Reminder Graph 改成按工作时段组织',
        done: false,
        createdAt: nowIso,
        updatedAt: nowIso,
      },
    ],
  })
}

function buildGatesDocument(nowIso: string): ReminderTimelineDocument {
  return baseDocument(nowIso, { items: originalGateItems(nowIso) })
}

function buildOverdueDocument(
  nowIso: string,
  today: string,
): ReminderTimelineDocument {
  const yesterday = shiftDateKey(today, -1)
  const items = originalGateItems(nowIso).map((item) => {
    if (item.id === 'milestone_mvp_acceptance') {
      return {
        ...item,
        targetDate: yesterday,
        scheduledDate: yesterday,
        milestoneStatus: 'due' as const,
      }
    }
    if (item.id === 'reminder_marketplace_after_mvp') {
      return {
        ...item,
        reminderStatus: 'ready' as const,
        scheduledDate: yesterday,
      }
    }
    return item
  })
  return baseDocument(nowIso, { items })
}

function buildSampleBoard(nowIso: string): TeamBoardDocument {
  const empty = emptyTeamBoardDocument(nowIso)
  return {
    ...empty,
    cards: [
      {
        id: 'card_sample_marketplace_gate',
        title: 'Marketplace stays behind MVP acceptance',
        summary: 'Keep Capability Marketplace parked until the MVP gate is marked passed.',
        why: 'The original Reminder Graph demo encoded this as a deferred reminder.',
        nextStep: 'Mark MVP 验收 passed, then unpark the Marketplace reminder.',
        relatedRefs: ['docs/features/Capability-Marketplace-Dev-Plan.md'],
        category: 'decision',
        status: 'focus',
        priority: 'high',
        signals: [],
        comments: [],
        archived: false,
        createdAt: nowIso,
        updatedAt: nowIso,
      },
      {
        id: 'card_sample_day_plan',
        title: 'Day plan needs a visible sample',
        summary: 'Morning / afternoon sessions should stay dated to today so the calendar is never empty.',
        category: 'feature',
        status: 'planned',
        priority: 'medium',
        relatedRefs: ['docs/features/Reminder-Graph-Dev-Plan.md'],
        signals: [],
        comments: [],
        archived: false,
        createdAt: nowIso,
        updatedAt: nowIso,
      },
    ],
    proposals: [
      {
        id: 'proposal_sample_digest',
        threadId: 'thread_sample_standup',
        threadTitle: 'Reminder Graph standup',
        threadKind: 'work',
        status: 'pending',
        approvalPolicy: 'any',
        requiredApproverIds: [],
        approvedByIds: [],
        participantIds: [],
        participantNames: ['Sample'],
        hideExcerpts: false,
        anonymousSource: false,
        windowStartAt: nowIso,
        windowEndAt: nowIso,
        createdAt: nowIso,
        updatedAt: nowIso,
        expiresAt: new Date(Date.parse(nowIso) + 3 * 86_400_000).toISOString(),
        publishedCardIds: [],
        candidates: [
          {
            id: 'cand_sample_digest',
            title: 'Seed sample dates to today',
            summary: 'Demo sessions should follow the current local day.',
            category: 'bug',
            priority: 'medium',
            confidence: 0.82,
            selected: true,
            mergeTargetCardId: null,
            mergeTargetTitle: null,
            messageIds: [],
            relatedRefs: [],
          },
        ],
      },
    ],
  }
}

export function buildReminderGraphSampleSnapshot(
  scenario: ReminderGraphSampleScenario = 'day',
  nowIso = new Date().toISOString(),
): ReminderGraphSampleSnapshot {
  const today = localDateKey(new Date(nowIso))
  const document =
    scenario === 'gates'
      ? buildGatesDocument(nowIso)
      : scenario === 'overdue'
        ? buildOverdueDocument(nowIso, today)
        : buildDayDocument(nowIso, today)
  const now = Date.parse(nowIso)
  const notificationMode = scenario === 'chat' ? 'chat' : 'mailbox'
  return {
    scenario,
    document,
    board: buildSampleBoard(nowIso),
    notifications: buildSampleMailbox(Number.isFinite(now) ? now : Date.now()),
    directory: buildSampleDirectory(),
    chat: buildSampleChat(notificationMode, Number.isFinite(now) ? now : Date.now()),
    focusPage: scenario === 'mailbox' || scenario === 'chat' ? 'notifications' : 'timeline',
  }
}

export function sampleExcerptForItem(
  item: ReminderTimelineItem,
  sourceIndex: number,
): ReminderSourceExcerptResult {
  const ref = item.sourceRefs?.[sourceIndex] ?? item.sourceRefs?.[0]
  if (!ref) {
    return {
      path: 'sample://reminder-graph',
      heading: item.title,
      content: item.summary ?? item.title,
      truncated: false,
      missing: false,
    }
  }
  const heading = ref.heading ?? item.title
  const excerpt = ref.excerpt ?? item.summary ?? item.title
  return {
    path: ref.path,
    heading,
    content: `# ${heading}\n\n${excerpt}\n\n_${item.title}_`,
    truncated: false,
    missing: false,
  }
}

function sortSessions(sessions: ReminderWorkSession[]): ReminderWorkSession[] {
  return [...sessions].sort((a, b) => {
    if (a.date !== b.date) return a.date.localeCompare(b.date)
    if (a.startTime !== b.startTime) return a.startTime.localeCompare(b.startTime)
    return a.id.localeCompare(b.id)
  })
}

function normalizeTimeOfDay(value: string): string {
  const match = /^(\d{1,2}):(\d{2})$/.exec(value.trim())
  if (!match) return value
  const hour = Number(match[1])
  const minute = match[2]!
  if (!Number.isFinite(hour) || hour > 23) return value
  return `${String(hour).padStart(2, '0')}:${minute}`
}

/** In-memory day-plan mutations for sample mode. Does not touch disk. */
export function applySampleDayMutation(
  document: ReminderTimelineDocument,
  mutation: ReminderDayMutation,
): ReminderTimelineDocument {
  const stamp = new Date().toISOString()
  const sessions = [...(document.sessions ?? [])]
  const memos = [...(document.memos ?? [])]
  let items = [...document.items]

  switch (mutation.op) {
    case 'upsert_session': {
      const input = mutation.session
      const startTime = normalizeTimeOfDay(input.startTime)
      const endTime = normalizeTimeOfDay(input.endTime)
      const existingIdx = input.id
        ? sessions.findIndex((entry) => entry.id === input.id)
        : -1
      if (existingIdx >= 0) {
        const prev = sessions[existingIdx]!
        sessions[existingIdx] = {
          ...prev,
          date: input.date,
          startTime,
          endTime,
          title: input.title,
          updatedAt: stamp,
        }
      } else {
        sessions.push({
          id: input.id ?? createReminderItemId('session'),
          date: input.date,
          startTime,
          endTime,
          title: input.title,
          createdAt: stamp,
          updatedAt: stamp,
        })
      }
      break
    }
    case 'delete_session': {
      const idx = sessions.findIndex((entry) => entry.id === mutation.sessionId)
      if (idx < 0) throw new Error(`Session not found: ${mutation.sessionId}`)
      const removed = sessions[idx]!
      sessions.splice(idx, 1)
      items = items.map((item) => {
        if (item.sessionId !== mutation.sessionId) return item
        return {
          ...item,
          sessionId: null,
          scheduledDate: item.scheduledDate ?? removed.date,
          updatedAt: stamp,
        }
      })
      break
    }
    case 'assign_item': {
      const itemIdx = items.findIndex((entry) => entry.id === mutation.itemId)
      if (itemIdx < 0) throw new Error(`Reminder item not found: ${mutation.itemId}`)
      const item = items[itemIdx]!
      if (mutation.sessionId) {
        const session = sessions.find((entry) => entry.id === mutation.sessionId)
        if (!session) throw new Error(`Session not found: ${mutation.sessionId}`)
        items[itemIdx] = {
          ...item,
          sessionId: mutation.sessionId,
          scheduledDate: session.date,
          userPinned: true,
          updatedAt: stamp,
        }
      } else {
        items[itemIdx] = {
          ...item,
          sessionId: null,
          scheduledDate:
            mutation.scheduledDate === undefined
              ? item.scheduledDate ?? null
              : mutation.scheduledDate,
          userPinned: true,
          updatedAt: stamp,
        }
      }
      break
    }
    case 'upsert_memo': {
      const input = mutation.memo
      const existingIdx = input.id
        ? memos.findIndex((entry) => entry.id === input.id)
        : -1
      if (existingIdx >= 0) {
        const prev = memos[existingIdx]!
        const done = input.done ?? prev.done
        memos[existingIdx] = {
          ...prev,
          text: input.text,
          done,
          ...(done && !prev.done && prev.status === 'building'
            ? { status: 'shipped' as const }
            : {}),
          updatedAt: stamp,
        }
      } else {
        const memo: ReminderMemo = {
          id: input.id ?? createReminderItemId('memo'),
          text: input.text,
          done: input.done ?? false,
          createdAt: stamp,
          updatedAt: stamp,
        }
        memos.unshift(memo)
      }
      break
    }
    case 'delete_memo': {
      const idx = memos.findIndex((entry) => entry.id === mutation.memoId)
      if (idx < 0) throw new Error(`Memo not found: ${mutation.memoId}`)
      memos.splice(idx, 1)
      break
    }
    case 'link_memo': {
      const idx = memos.findIndex((entry) => entry.id === mutation.memoId)
      if (idx < 0) throw new Error(`Memo not found: ${mutation.memoId}`)
      const prev = memos[idx]!
      memos[idx] = {
        ...prev,
        ...(mutation.status ? { status: mutation.status } : {}),
        ...(mutation.linkedChatSessionId
          ? { linkedChatSessionId: mutation.linkedChatSessionId }
          : {}),
        ...(mutation.linkedThesisId ? { linkedThesisId: mutation.linkedThesisId } : {}),
        updatedAt: stamp,
      }
      break
    }
    case 'set_checklist': {
      const itemIdx = items.findIndex((entry) => entry.id === mutation.itemId)
      if (itemIdx < 0) throw new Error(`Reminder item not found: ${mutation.itemId}`)
      items[itemIdx] = {
        ...items[itemIdx]!,
        checklist: mutation.checklist,
        updatedAt: stamp,
      }
      break
    }
    case 'promote_memo': {
      const idx = memos.findIndex((entry) => entry.id === mutation.memoId)
      if (idx < 0) throw new Error(`Memo not found: ${mutation.memoId}`)
      const memo = memos[idx]!
      items.push({
        id: createReminderItemId('reminder'),
        kind: 'reminder',
        title: memo.text.slice(0, 120),
        summary: memo.text.slice(0, 1_000),
        checklist: [],
        phaseIndex: 50,
        manualOrder: 0,
        reminderStatus: 'ready',
        dependsOn: [],
        sourceRefs: [],
        supersededSources: [],
        userPinned: true,
        locked: false,
        featureIds: [],
        sessionId: mutation.sessionId ?? null,
        scheduledDate: mutation.date,
        createdAt: stamp,
        updatedAt: stamp,
      })
      memos[idx] = { ...memo, done: true, updatedAt: stamp }
      break
    }
    default: {
      const _exhaustive: never = mutation
      throw new Error(`Unsupported mutation: ${JSON.stringify(_exhaustive)}`)
    }
  }

  return {
    ...document,
    items,
    sessions: sortSessions(sessions),
    memos,
  }
}

export function applySampleMilestoneStatus(
  document: ReminderTimelineDocument,
  milestoneId: string,
  passed: boolean,
): ReminderTimelineDocument {
  const stamp = new Date().toISOString()
  const items = document.items.map((item) => {
    if (item.id !== milestoneId || item.kind !== 'milestone') return item
    return {
      ...item,
      milestoneStatus: passed ? ('passed' as const) : ('upcoming' as const),
      manualCompleteAt: passed ? stamp : null,
      updatedAt: stamp,
    }
  })
  const byId = new Map(items.map((item) => [item.id, item]))
  const nextItems = items.map((item) => {
    if (item.kind !== 'reminder') return item
    if (item.reminderStatus === 'done' || item.reminderStatus === 'dropped') return item
    if (item.reminderStatus === 'conflict' || item.reminderStatus === 'snoozed') return item
    const deps = item.dependsOn ?? []
    if (deps.length === 0) return item
    const ready = deps.every((id) => {
      const dep = byId.get(id)
      return dep?.kind === 'milestone' && dep.milestoneStatus === 'passed'
    })
    const reminderStatus = ready ? ('ready' as const) : ('parked' as const)
    if (item.reminderStatus === reminderStatus) return item
    return { ...item, reminderStatus, updatedAt: stamp }
  })
  return { ...document, items: nextItems }
}

export function applySampleReorder(
  document: ReminderTimelineDocument,
  itemId: string,
  phaseIndex: number,
  manualOrder: number,
): ReminderTimelineDocument {
  const stamp = new Date().toISOString()
  return {
    ...document,
    items: document.items.map((item) =>
      item.id === itemId
        ? { ...item, phaseIndex, manualOrder, userPinned: true, updatedAt: stamp }
        : item,
    ),
  }
}

export function sampleAskReply(locale: string): string {
  if (locale === 'zh') {
    return '这是 Reminder Graph 开发示例。上午时段里「Marketplace 延后」仍停在 MVP 验收之后；「日视图」已经 ready。示例模式不会改真实 timeline.json。'
  }
  return 'This is the Reminder Graph dev sample. In the morning session, Marketplace stays parked behind MVP acceptance, while the day-view task is ready. Sample mode does not write the real timeline.json.'
}
