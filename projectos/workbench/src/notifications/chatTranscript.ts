import type { ChatMessage } from './collaborationChatTypes'

/** Consecutive bubbles from one author within this window share one avatar/name. */
export const GROUP_WINDOW_MS = 5 * 60_000

export type TranscriptGroupPos = 'single' | 'first' | 'middle' | 'last'

export type TranscriptVariant = 'bubble' | 'system' | 'task' | 'event' | 'proposal' | 'github'

export type TranscriptDayLabel = 'today' | 'yesterday' | 'date'

export type TranscriptRow =
  | { type: 'day'; key: string; at: number; label: TranscriptDayLabel }
  | { type: 'unread'; key: string; count: number }
  | {
      type: 'message'
      key: string
      message: ChatMessage
      mine: boolean
      variant: TranscriptVariant
      groupPos: TranscriptGroupPos
    }

export interface BuildTranscriptOptions {
  selfId: string
  now?: number
  /** First message that was unread when the thread opened; the divider is placed before it. */
  unreadFromId?: string
  groupWindowMs?: number
}

function startOfDay(at: number): number {
  const date = new Date(at)
  date.setHours(0, 0, 0, 0)
  return date.getTime()
}

export function dayLabelFor(at: number, now: number): TranscriptDayLabel {
  const today = startOfDay(now)
  const day = startOfDay(at)
  if (day === today) return 'today'
  const yesterday = new Date(today)
  yesterday.setDate(yesterday.getDate() - 1)
  if (day === yesterday.getTime()) return 'yesterday'
  return 'date'
}

export function variantFor(message: ChatMessage): TranscriptVariant {
  if (message.kind === 'board_digest_proposal' && message.proposalId) return 'proposal'
  if (message.kind === 'github_event' && message.githubEvent) return 'github'
  if (message.kind === 'system' || message.authorId === 'system') return 'system'
  if (message.kind === 'task_card') return 'task'
  if (message.kind === 'agent_event') return 'event'
  return 'bubble'
}

function canGroup(prev: ChatMessage, next: ChatMessage, windowMs: number): boolean {
  return (
    variantFor(prev) === 'bubble' &&
    variantFor(next) === 'bubble' &&
    prev.authorId === next.authorId &&
    next.createdAt - prev.createdAt <= windowMs &&
    startOfDay(prev.createdAt) === startOfDay(next.createdAt)
  )
}

/**
 * Pure transcript layout: sorts by time, injects day separators and an unread divider,
 * and tags each message with its position inside an author group.
 */
export function buildTranscriptRows(
  messages: ChatMessage[],
  options: BuildTranscriptOptions,
): TranscriptRow[] {
  const { selfId, now = Date.now(), unreadFromId, groupWindowMs = GROUP_WINDOW_MS } = options
  const sorted = [...messages].sort((a, b) => a.createdAt - b.createdAt)

  const unreadIndex = unreadFromId ? sorted.findIndex((message) => message.id === unreadFromId) : -1
  const unreadCount =
    unreadIndex < 0
      ? 0
      : sorted.slice(unreadIndex).filter((message) => message.authorId !== selfId).length

  // Which messages start a new group (day change, unread divider, or non-groupable pair).
  const continuesPrev: boolean[] = sorted.map((message, index) => {
    if (index === 0) return false
    if (index === unreadIndex) return false
    return canGroup(sorted[index - 1]!, message, groupWindowMs)
  })

  const rows: TranscriptRow[] = []
  let lastDay = -1
  sorted.forEach((message, index) => {
    const day = startOfDay(message.createdAt)
    if (day !== lastDay) {
      rows.push({
        type: 'day',
        key: `day:${day}`,
        at: message.createdAt,
        label: dayLabelFor(message.createdAt, now),
      })
      lastDay = day
    }
    if (index === unreadIndex) {
      rows.push({ type: 'unread', key: `unread:${message.id}`, count: unreadCount })
    }
    const variant = variantFor(message)
    const startsGroup = !continuesPrev[index]
    const endsGroup = !continuesPrev[index + 1]
    const groupPos: TranscriptGroupPos =
      startsGroup && endsGroup ? 'single' : startsGroup ? 'first' : endsGroup ? 'last' : 'middle'
    rows.push({
      type: 'message',
      key: message.id,
      message,
      mine: message.authorId === selfId,
      variant,
      groupPos,
    })
  })
  return rows
}

/** For each task id, the id of its most recent message (where the advance action lives). */
export function latestMessageIdByTask(messages: ChatMessage[]): Map<string, string> {
  const latest = new Map<string, ChatMessage>()
  for (const message of messages) {
    if (!message.taskId) continue
    const current = latest.get(message.taskId)
    if (!current || message.createdAt >= current.createdAt) latest.set(message.taskId, message)
  }
  return new Map([...latest].map(([taskId, message]) => [taskId, message.id]))
}
