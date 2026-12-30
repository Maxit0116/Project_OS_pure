import { describe, expect, it } from 'vitest'
import type { StreamingDeltaEvent } from '@contracts/index'
import {
  applyStreamingDeltaToMessages,
  finalizeStreamingMessage,
} from './applyStreamingDelta'

function delta(
  partial: Partial<StreamingDeltaEvent> & Pick<StreamingDeltaEvent, 'type' | 'delta'>,
): StreamingDeltaEvent {
  return {
    version: '0.1.0',
    eventId: partial.eventId ?? `evt_${Math.random().toString(36).slice(2, 8)}`,
    runId: partial.runId ?? 'run_1',
    timestamp: partial.timestamp ?? '2026-12-30T00:00:00.000Z',
    type: partial.type,
    delta: partial.delta,
    ...(partial.messageId ? { messageId: partial.messageId } : {}),
    ...(partial.requestId ? { requestId: partial.requestId } : {}),
  }
}

describe('applyStreamingDeltaToMessages', () => {
  it('creates then appends text deltas into one streaming assistant message', () => {
    const first = applyStreamingDeltaToMessages(
      [],
      delta({ type: 'assistant_text_delta', delta: 'Hel', messageId: 'msg_1' }),
    )
    expect(first).toEqual([
      expect.objectContaining({
        id: 'msg_1',
        role: 'assistant',
        content: 'Hel',
        streaming: true,
      }),
    ])
    const second = applyStreamingDeltaToMessages(
      first,
      delta({ type: 'assistant_text_delta', delta: 'lo', messageId: 'msg_1' }),
    )
    expect(second[0]?.content).toBe('Hello')
    expect(second[0]?.streaming).toBe(true)
  })

  it('accumulates reasoning separately and finalizes streaming', () => {
    const withReason = applyStreamingDeltaToMessages(
      [],
      delta({
        type: 'assistant_reasoning_delta',
        delta: 'think',
        messageId: 'msg_2',
      }),
    )
    expect(withReason[0]?.content).toBe('')
    expect(withReason[0]?.streamingReasoning).toBe('think')
    const done = finalizeStreamingMessage(withReason, 'msg_2')
    expect(done[0]?.streaming).toBe(false)
  })
})
