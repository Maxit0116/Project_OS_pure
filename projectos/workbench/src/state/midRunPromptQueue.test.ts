import { describe, expect, it } from 'vitest'
import { emptyComposerDraft } from '@contracts/index'
import {
  clearQueuedPrompts,
  dequeuePrompt,
  enqueuePrompt,
  isAgentTurnBusy,
  removeQueuedPrompt,
} from './midRunPromptQueue'

describe('midRunPromptQueue', () => {
  it('enqueues trimmed drafts and ignores empty text', () => {
    const first = enqueuePrompt([], emptyComposerDraft('  hello  '))
    expect(first).toHaveLength(1)
    expect(first[0]?.draft.text).toBe('hello')
    expect(enqueuePrompt(first, emptyComposerDraft('   '))).toEqual(first)
  })

  it('removes and clears queued items', () => {
    const queue = enqueuePrompt(
      enqueuePrompt([], emptyComposerDraft('one')),
      emptyComposerDraft('two'),
    )
    const removed = removeQueuedPrompt(queue, queue[0]!.id)
    expect(removed).toHaveLength(1)
    expect(removed[0]?.draft.text).toBe('two')
    expect(clearQueuedPrompts()).toEqual([])
  })

  it('dequeues FIFO', () => {
    const queue = enqueuePrompt(
      enqueuePrompt([], emptyComposerDraft('one')),
      emptyComposerDraft('two'),
    )
    const first = dequeuePrompt(queue)
    expect(first?.next.draft.text).toBe('one')
    expect(first?.rest).toHaveLength(1)
    expect(dequeuePrompt([])).toBeNull()
  })

  it('detects a busy agent turn', () => {
    expect(isAgentTurnBusy({ flowStatus: 'running', refineLoading: false })).toBe(true)
    expect(isAgentTurnBusy({ flowStatus: 'idle', refineLoading: true })).toBe(true)
    expect(isAgentTurnBusy({ flowStatus: 'complete', refineLoading: false })).toBe(false)
  })
})
