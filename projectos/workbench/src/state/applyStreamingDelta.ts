import type { StreamingDeltaEvent } from '@contracts/index'
import type { ChatMessage } from './workbenchStore'

export interface StreamingChatMessage extends ChatMessage {
  /** True while token deltas are still arriving for this assistant turn. */
  streaming?: boolean
  /** Accumulated provider reasoning while streaming (optional UI). */
  streamingReasoning?: string
}

/**
 * Apply a streaming delta to the chat transcript. Creates a placeholder assistant
 * message when none exists for `messageId` / the active run.
 */
export function applyStreamingDeltaToMessages(
  messages: readonly StreamingChatMessage[],
  event: StreamingDeltaEvent,
): StreamingChatMessage[] {
  const messageId = event.messageId ?? `stream_${event.runId}`
  const existingIndex = messages.findIndex((message) => message.id === messageId)

  if (existingIndex < 0) {
    const created: StreamingChatMessage = {
      id: messageId,
      role: 'assistant',
      content: event.type === 'assistant_text_delta' ? event.delta : '',
      format: 'markdown',
      timestamp: event.timestamp,
      streaming: true,
      ...(event.type === 'assistant_reasoning_delta'
        ? { streamingReasoning: event.delta }
        : {}),
    }
    return [...messages, created]
  }

  return messages.map((message, index) => {
    if (index !== existingIndex) return message
    if (event.type === 'assistant_text_delta') {
      return {
        ...message,
        content: `${message.content ?? ''}${event.delta}`,
        streaming: true,
        timestamp: event.timestamp,
      }
    }
    return {
      ...message,
      streamingReasoning: `${message.streamingReasoning ?? ''}${event.delta}`,
      streaming: true,
      timestamp: event.timestamp,
    }
  })
}

/** Mark the streaming assistant message as finished (keeps content). */
export function finalizeStreamingMessage(
  messages: readonly StreamingChatMessage[],
  messageId: string,
): StreamingChatMessage[] {
  return messages.map((message) =>
    message.id === messageId
      ? { ...message, streaming: false }
      : message,
  )
}
