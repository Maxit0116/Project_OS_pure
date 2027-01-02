import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { useReminderGraphSampleStore } from '../components/ReminderGraph/sample/reminderGraphSampleStore'
import { useReminderGraphStore } from './reminderGraphStore'

describe('reminderGraphStore authoring seam', () => {
  beforeEach(() => {
    useReminderGraphSampleStore.getState().enable('day')
    const document = useReminderGraphSampleStore.getState().snapshot.document
    useReminderGraphStore.setState({
      document,
      composerDraft: 'keep this draft',
      selectedDate: document.sessions?.[0]?.date ?? '2026-12-29',
      selectedId: null,
      busy: false,
      askReply: null,
      error: null,
    })
  })

  afterEach(() => {
    useReminderGraphStore.getState().clear()
    useReminderGraphSampleStore.getState().disable()
  })

  it('keeps the fixed composer draft when sendAuthoringTurn gets an explicit prompt', async () => {
    await useReminderGraphStore.getState().sendAuthoringTurn({
      prompt: '今天上午这两个任务可以并行吗？',
    })
    expect(useReminderGraphStore.getState().composerDraft).toBe('keep this draft')
    expect(useReminderGraphStore.getState().askReply ?? '').toMatch(/Marketplace|日视图|上午/)
  })

  it('keeps the draft after a clarify turn from the composer', async () => {
    useReminderGraphStore.setState({ composerDraft: '提醒我' })
    await useReminderGraphStore.getState().sendAuthoringTurn()
    expect(useReminderGraphStore.getState().composerDraft).toBe('提醒我')
    expect(useReminderGraphStore.getState().askReply ?? '').toMatch(/叫什么|时候/)
    expect(useReminderGraphStore.getState().document?.pendingEditOffer).toBeFalsy()
  })

  it('clears the pending-write reply after accept', async () => {
    await useReminderGraphStore.getState().sendAuthoringTurn({
      prompt: '提醒我明天下午 3 点检查登录流程图',
    })
    expect(useReminderGraphStore.getState().askReply ?? '').toMatch(/确认后/)
    await useReminderGraphStore.getState().acceptEditOffer()
    expect(useReminderGraphStore.getState().document?.pendingEditOffer).toBeFalsy()
    expect(useReminderGraphStore.getState().askReply).toBeNull()
    expect(
      useReminderGraphStore
        .getState()
        .document?.items.some((item) => item.title.includes('检查登录流程图')),
    ).toBe(true)
  })
})
