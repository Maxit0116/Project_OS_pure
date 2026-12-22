export type AgentPoolAgentKind = 'general' | 'workforce' | 'compose'

export interface AgentPoolAgentIdentity {
  kind: AgentPoolAgentKind
  definitionId: string | null
  displayName: string
  roleLabel: string | null
  seed: string
  mark: string
}

export interface AgentPoolAgentRef {
  definitionId?: string | null
  displayName?: string | null
  roleLabel?: string | null
}

export function hashHue(input: string): number {
  let hash = 0
  for (let i = 0; i < input.length; i += 1) {
    hash = (hash * 31 + input.charCodeAt(i)) >>> 0
  }
  return hash % 360
}

export function avatarMark(name: string): string {
  const trimmed = name.trim()
  if (!trimmed) return 'A'
  const first = trimmed[0]!
  if (/[\u3400-\u9fff]/u.test(first)) return first
  const parts = trimmed.split(/[\s/_-]+/u).filter(Boolean)
  if (parts.length >= 2) {
    return `${parts[0]![0] ?? ''}${parts[1]![0] ?? ''}`.toUpperCase()
  }
  return first.toUpperCase()
}

export function generalAgentIdentity(displayName: string): AgentPoolAgentIdentity {
  const name = displayName.trim() || 'General Agent'
  return {
    kind: 'general',
    definitionId: null,
    displayName: name,
    roleLabel: null,
    seed: 'general-agent',
    mark: avatarMark(name),
  }
}

export function workforceAgentIdentity(
  ref: AgentPoolAgentRef,
  fallbackName: string,
): AgentPoolAgentIdentity {
  const definitionId = ref.definitionId?.trim() || null
  if (!definitionId) return generalAgentIdentity(fallbackName)
  const displayName = ref.displayName?.trim() || fallbackName
  return {
    kind: 'workforce',
    definitionId,
    displayName,
    roleLabel: ref.roleLabel?.trim() || null,
    seed: definitionId,
    mark: avatarMark(displayName),
  }
}

export function composeAgentIdentity(slotId: string, name: string): AgentPoolAgentIdentity {
  const displayName = name.trim() || slotId
  return {
    kind: 'compose',
    definitionId: null,
    displayName,
    roleLabel: null,
    seed: `compose:${slotId}`,
    mark: avatarMark(displayName),
  }
}

export function resolveLaneAgent(options: {
  kind?: AgentPoolAgentKind
  slotId?: string
  slotName?: string
  agent?: AgentPoolAgentRef | null
  generalName: string
}): AgentPoolAgentIdentity {
  if (options.kind === 'compose' && options.slotId) {
    if (options.agent?.definitionId) {
      return workforceAgentIdentity(options.agent, options.slotName || options.generalName)
    }
    return composeAgentIdentity(options.slotId, options.slotName || options.slotId)
  }
  if (options.agent?.definitionId) {
    return workforceAgentIdentity(options.agent, options.generalName)
  }
  return generalAgentIdentity(options.generalName)
}
