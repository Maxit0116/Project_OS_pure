import { describe, expect, it } from 'vitest'
import type { PromptContextSnapshot } from '@contracts/main-prompt'
import { resolveMainPromptDelivery } from './resolveMainPromptDelivery'

function snapshot(
  surfaceId: PromptContextSnapshot['surfaceId'],
  refs: PromptContextSnapshot['refs'] = [],
): PromptContextSnapshot {
  return {
    projectId: 'proj',
    surfaceId,
    capturedAt: '2026-12-29T00:00:00.000Z',
    title: surfaceId,
    refs,
    focusRestore: { surfaceId },
  }
}

describe('resolveMainPromptDelivery', () => {
  it('keeps diagram delivery on the diagram surface', () => {
    expect(resolveMainPromptDelivery(snapshot('diagram'), 'diagram-generate')).toBe('diagram')
  })

  it('sends a selected function-map node through the node adapter', () => {
    expect(
      resolveMainPromptDelivery(
        snapshot('function-map', [{ kind: 'node', id: 'n1', label: 'Auth' }]),
        'node-prompt',
      ),
    ).toBe('node')
  })

  it('sends reminder and marketplace surfaces through their dedicated adapters', () => {
    expect(resolveMainPromptDelivery(snapshot('reminder'), 'reminder-authoring')).toBe('reminder')
    expect(resolveMainPromptDelivery(snapshot('marketplace'), 'marketplace-compose')).toBe(
      'marketplace',
    )
    expect(resolveMainPromptDelivery(snapshot('organization'), 'organization-steer')).toBe(
      'organization_v2',
    )
    expect(resolveMainPromptDelivery(snapshot('loops'), 'loop-authoring')).toBe('loops')
  })

  it('falls back to chat with context on settings and code', () => {
    expect(resolveMainPromptDelivery(snapshot('settings'), 'fallback-chat')).toBe('fallback-chat')
    expect(resolveMainPromptDelivery(snapshot('code'), 'fallback-chat')).toBe('fallback-chat')
  })

  it('continues the current chat session from chat and chat history', () => {
    expect(resolveMainPromptDelivery(snapshot('chat'), 'chat')).toBe('chat')
    expect(resolveMainPromptDelivery(snapshot('chat-history'), 'chat')).toBe('chat')
  })
})
