import { beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => {
  const workbench = {
    project: { projectId: 'proj_1' } as { projectId: string } | null,
    client: { getThesisSession: vi.fn() } as Record<string, unknown> | null,
    locale: 'en',
    firstPrinciplesBusy: false,
    pendingFirstPrinciples: null as unknown,
    pushToast: vi.fn(),
    beginFirstPrinciplesFromVision: vi.fn(),
  }
  const chat = {
    heads: [] as Array<{ id: string }>,
    createSession: vi.fn(),
    switchSession: vi.fn(),
    syncActiveHeadFromWorkbench: vi.fn(),
    schedulePersist: vi.fn(),
  }
  const reminder = {
    document: { memos: [] as Array<Record<string, unknown>> },
    linkMemo: vi.fn(),
  }
  return { workbench, chat, reminder }
})

vi.mock('./workbenchStore', () => ({
  useWorkbenchStore: {
    getState: () => mocks.workbench,
    setState: (patch: Record<string, unknown>) => Object.assign(mocks.workbench, patch),
  },
}))
vi.mock('./chatSessionStore', () => ({
  useChatSessionStore: { getState: () => mocks.chat },
}))
vi.mock('./reminderGraphStore', () => ({
  useReminderGraphStore: { getState: () => mocks.reminder },
}))

import { openMemoInDeepTalk } from './reminderMemoIdea'

const memo = { id: 'memo_1', text: 'let users drag ideas into chat', done: false }

describe('openMemoInDeepTalk', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mocks.workbench.project = { projectId: 'proj_1' }
    mocks.workbench.firstPrinciplesBusy = false
    mocks.workbench.pendingFirstPrinciples = null
    mocks.workbench.client = { getThesisSession: vi.fn() }
    mocks.chat.heads = []
    mocks.reminder.document = { memos: [{ ...memo }] }
    mocks.chat.createSession.mockResolvedValue('chat_new')
    mocks.workbench.beginFirstPrinciplesFromVision.mockImplementation(async () => {
      mocks.workbench.pendingFirstPrinciples = {
        id: 'fp_1',
        origin: { kind: 'reminder_memo', memoId: 'memo_1' },
      }
    })
    mocks.reminder.linkMemo.mockResolvedValue(undefined)
  })

  it('opens a NEW DeepTalk chat seeded with the idea and links the memo', async () => {
    const result = await openMemoInDeepTalk('memo_1')

    expect(result).toBe('created')
    expect(mocks.chat.createSession).toHaveBeenCalledWith(
      expect.objectContaining({ chatMode: 'deeptalk', seedWelcome: false }),
    )
    expect(mocks.chat.switchSession).not.toHaveBeenCalled()
    expect(mocks.workbench.beginFirstPrinciplesFromVision).toHaveBeenCalledWith(
      memo.text,
      {
        origin: { kind: 'reminder_memo', memoId: 'memo_1' },
        source: { kind: 'reminder_memo', memoId: 'memo_1' },
      },
    )
    expect(mocks.reminder.linkMemo).toHaveBeenCalledWith('memo_1', {
      status: 'exploring',
      linkedChatSessionId: 'chat_new',
      linkedThesisId: 'fp_1',
    })
  })

  it('jumps back to the existing thread instead of opening a second one', async () => {
    mocks.reminder.document = {
      memos: [
        {
          ...memo,
          status: 'exploring',
          linkedChatSessionId: 'chat_old',
          linkedThesisId: 'fp_old',
        },
      ],
    }
    mocks.chat.heads = [{ id: 'chat_old' }]
    const thesis = { id: 'fp_old', status: 'layer_active' }
    ;(mocks.workbench.client as { getThesisSession: ReturnType<typeof vi.fn> }).getThesisSession
      .mockResolvedValue(thesis)

    const result = await openMemoInDeepTalk('memo_1')

    expect(result).toBe('reopened')
    expect(mocks.chat.switchSession).toHaveBeenCalledWith('chat_old')
    expect(mocks.chat.createSession).not.toHaveBeenCalled()
    expect(mocks.workbench.beginFirstPrinciplesFromVision).not.toHaveBeenCalled()
    expect(mocks.workbench.pendingFirstPrinciples).toEqual(thesis)
  })

  it('starts fresh when the linked chat was deleted', async () => {
    mocks.reminder.document = {
      memos: [{ ...memo, status: 'exploring', linkedChatSessionId: 'chat_gone' }],
    }
    mocks.chat.heads = []

    expect(await openMemoInDeepTalk('memo_1')).toBe('created')
    expect(mocks.chat.createSession).toHaveBeenCalledTimes(1)
  })

  it('does nothing while DeepTalk is busy, the memo is missing, or there is no project', async () => {
    mocks.workbench.firstPrinciplesBusy = true
    expect(await openMemoInDeepTalk('memo_1')).toBe('skipped')
    mocks.workbench.firstPrinciplesBusy = false
    expect(await openMemoInDeepTalk('nope')).toBe('skipped')
    mocks.workbench.project = null
    expect(await openMemoInDeepTalk('memo_1')).toBe('skipped')
    expect(mocks.chat.createSession).not.toHaveBeenCalled()
  })

  it('leaves the memo untouched when DeepTalk fails to start', async () => {
    mocks.workbench.beginFirstPrinciplesFromVision.mockImplementation(async () => {
      mocks.workbench.pendingFirstPrinciples = null
    })
    expect(await openMemoInDeepTalk('memo_1')).toBe('skipped')
    expect(mocks.reminder.linkMemo).not.toHaveBeenCalled()
  })
})
