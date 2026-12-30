import type { ComposerDraft } from '@contracts/index'
import { emptyComposerDraft } from '@contracts/index'

export interface QueuedPromptItem {
  id: string
  draft: ComposerDraft
  queuedAt: string
}

export function createQueuedPromptItem(
  draft: ComposerDraft,
  id: string = `queued_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
  queuedAt: string = new Date().toISOString(),
): QueuedPromptItem {
  return {
    id,
    draft: {
      ...draft,
      text: draft.text.trim(),
    },
    queuedAt,
  }
}

export function enqueuePrompt(
  queue: readonly QueuedPromptItem[],
  draft: ComposerDraft,
): QueuedPromptItem[] {
  const text = draft.text.trim()
  if (!text) return [...queue]
  return [...queue, createQueuedPromptItem({ ...draft, text })]
}

export function removeQueuedPrompt(
  queue: readonly QueuedPromptItem[],
  id: string,
): QueuedPromptItem[] {
  return queue.filter((item) => item.id !== id)
}

export function clearQueuedPrompts(): QueuedPromptItem[] {
  return []
}

/**
 * Pop the head of the queue. Returns null when empty.
 */
export function dequeuePrompt(
  queue: readonly QueuedPromptItem[],
): { next: QueuedPromptItem; rest: QueuedPromptItem[] } | null {
  if (queue.length === 0) return null
  const [next, ...rest] = queue
  if (!next) return null
  return { next, rest }
}

export function isAgentTurnBusy(state: {
  flowStatus: string
  refineLoading: boolean
}): boolean {
  return state.flowStatus === 'running' || state.refineLoading
}

export function draftFromQueuedItem(item: QueuedPromptItem): ComposerDraft {
  return item.draft.text
    ? item.draft
    : emptyComposerDraft()
}
