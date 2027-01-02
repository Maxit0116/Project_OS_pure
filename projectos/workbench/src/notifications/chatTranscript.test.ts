import { describe, expect, it } from 'vitest'
import {
  buildTranscriptRows,
  dayLabelFor,
  latestMessageIdByTask,
  type TranscriptRow,
} from './chatTranscript'
import type { ChatMessage } from './collaborationChatTypes'

const ME = 'person_me'
const NOW = new Date(2026, 11, 21, 15, 0, 0).getTime()
const MIN = 60_000

function msg(id: string, authorId: string, at: number, extra: Partial<ChatMessage> = {}): ChatMessage {
  return { id, threadId: 't', authorId, body: id, createdAt: at, kind: 'text', ...extra }
}

function messageRows(rows: TranscriptRow[]) {
  return rows.flatMap((row) => (row.type === 'message' ? [row] : []))
}

describe('buildTranscriptRows', () => {
  it('groups consecutive messages from one author inside the window', () => {
    const rows = messageRows(
      buildTranscriptRows(
        [
          msg('a1', 'person_alice', NOW - 10 * MIN),
          msg('a2', 'person_alice', NOW - 9 * MIN),
          msg('a3', 'person_alice', NOW - 8 * MIN),
          msg('b1', 'person_bob', NOW - 7 * MIN),
        ],
        { selfId: ME, now: NOW },
      ),
    )
    expect(rows.map((row) => row.groupPos)).toEqual(['first', 'middle', 'last', 'single'])
  })

  it('breaks groups on long gaps and across authors', () => {
    const rows = messageRows(
      buildTranscriptRows(
        [msg('a1', 'person_alice', NOW - 60 * MIN), msg('a2', 'person_alice', NOW - 10 * MIN)],
        { selfId: ME, now: NOW },
      ),
    )
    expect(rows.map((row) => row.groupPos)).toEqual(['single', 'single'])
  })

  it('never groups cards or system messages', () => {
    const rows = messageRows(
      buildTranscriptRows(
        [
          msg('s1', 'system', NOW - 3 * MIN, { kind: 'system' }),
          msg('s2', 'system', NOW - 2 * MIN, { kind: 'system' }),
          msg('t1', ME, NOW - MIN, { kind: 'task_card', taskId: 'x' }),
        ],
        { selfId: ME, now: NOW },
      ),
    )
    expect(rows.map((row) => row.variant)).toEqual(['system', 'system', 'task'])
    expect(rows.every((row) => row.groupPos === 'single')).toBe(true)
  })

  it('inserts day separators with today / yesterday labels', () => {
    const yesterday = NOW - 24 * 60 * MIN
    const older = NOW - 5 * 24 * 60 * MIN
    const rows = buildTranscriptRows(
      [msg('o', 'person_bob', older), msg('y', 'person_bob', yesterday), msg('n', 'person_bob', NOW)],
      { selfId: ME, now: NOW },
    )
    const days = rows.flatMap((row) => (row.type === 'day' ? [row.label] : []))
    expect(days).toEqual(['date', 'yesterday', 'today'])
    expect(dayLabelFor(NOW, NOW)).toBe('today')
  })

  it('places the unread divider before the first unread message from others', () => {
    const rows = buildTranscriptRows(
      [
        msg('a', 'person_bob', NOW - 5 * MIN),
        msg('mine', ME, NOW - 4 * MIN),
        msg('b', 'person_bob', NOW - 3 * MIN),
        msg('c', 'person_bob', NOW - 2 * MIN),
      ],
      { selfId: ME, now: NOW, unreadFromId: 'b' },
    )
    const dividerIndex = rows.findIndex((row) => row.type === 'unread')
    const next = rows[dividerIndex + 1]
    expect(dividerIndex).toBeGreaterThan(-1)
    const divider = rows[dividerIndex]
    expect(divider?.type === 'unread' && divider.count).toBe(2)
    expect(next?.type === 'message' && next.message.id).toBe('b')
    // the divider also splits the author group
    const b = messageRows(rows).find((row) => row.message.id === 'b')
    expect(b?.groupPos).toBe('first')
  })

  it('omits the divider when nothing is unread', () => {
    const rows = buildTranscriptRows([msg('a', 'person_bob', NOW)], { selfId: ME, now: NOW })
    expect(rows.some((row) => row.type === 'unread')).toBe(false)
  })

  it('marks own messages', () => {
    const rows = messageRows(buildTranscriptRows([msg('m', ME, NOW)], { selfId: ME, now: NOW }))
    expect(rows[0]?.mine).toBe(true)
  })
})

describe('latestMessageIdByTask', () => {
  it('returns the newest message per task', () => {
    const map = latestMessageIdByTask([
      msg('1', ME, 1, { taskId: 'x' }),
      msg('2', 'agent_fe_specialist', 2, { taskId: 'x' }),
      msg('3', ME, 3),
    ])
    expect(map.get('x')).toBe('2')
    expect(map.size).toBe(1)
  })
})
