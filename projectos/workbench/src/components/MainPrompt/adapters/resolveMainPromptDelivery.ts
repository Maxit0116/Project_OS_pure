import type { PromptCapability, PromptContextSnapshot } from '@contracts/main-prompt'

export type MainPromptDelivery =
  | 'diagram'
  | 'wireframe'
  | 'reminder'
  | 'loops'
  | 'organization_v2'
  | 'marketplace'
  | 'node'
  | 'chat'
  | 'fallback-chat'

export function resolveMainPromptDelivery(
  snapshot: PromptContextSnapshot,
  capability: PromptCapability | undefined,
): MainPromptDelivery {
  if (capability === 'reminder-authoring' || snapshot.surfaceId === 'reminder') {
    return 'reminder'
  }
  if (capability === 'organization-steer' || snapshot.surfaceId === 'organization') {
    return 'organization_v2'
  }
  if (capability === 'loop-authoring' || snapshot.surfaceId === 'loops') {
    return 'loops'
  }
  if (capability === 'marketplace-compose' || snapshot.surfaceId === 'marketplace') {
    return 'marketplace'
  }
  if (capability === 'wireframe-generate' || snapshot.surfaceId === 'wireframe') {
    return 'wireframe'
  }
  if (capability === 'diagram-generate' || snapshot.surfaceId === 'diagram') {
    return 'diagram'
  }

  if (
    (capability === 'node-prompt' || snapshot.surfaceId === 'function-map') &&
    snapshot.refs.some((ref) => ref.kind === 'node')
  ) {
    return 'node'
  }

  if (
    snapshot.surfaceId === 'chat' ||
    snapshot.surfaceId === 'chat-history' ||
    capability === 'chat'
  ) {
    return 'chat'
  }

  return 'fallback-chat'
}
