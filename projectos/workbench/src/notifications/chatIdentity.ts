import type { CollabRoleTag } from './collaborationChatTypes'
import { agentById, personById, SELF_PERSON_ID } from './collaborationDirectory'

/** Author id for GitHub activity cards (PRs, CI, reviews). */
export const GITHUB_BOT_ID = 'github'

export type ChatIdentityKind = 'self' | 'human' | 'agent' | 'system' | 'bot'

export interface ChatIdentity {
  id: string
  kind: ChatIdentityKind
  displayName: string
  /** GitHub login for humans only; agents/system never resolve to a GitHub avatar. */
  githubLogin?: string
  /** First role tag of a human (i18n key `notificationCenter.chat.role.<tag>`). */
  roleTag?: CollabRoleTag
  /** Free-form role label for installed specialist agents (e.g. "Frontend"). */
  agentRoleLabel?: string
  /** Stable 0–359 hue derived from the id; drives name color and avatar fallback tint. */
  hue: number
}

/** Small deterministic string hash (FNV-1a) → hue in [0, 360). */
export function hueForId(id: string): number {
  let hash = 2166136261
  for (let i = 0; i < id.length; i += 1) {
    hash ^= id.charCodeAt(i)
    hash = Math.imul(hash, 16777619)
  }
  return (hash >>> 0) % 360
}

export function githubAvatarUrl(login: string, size: number): string {
  const px = Math.max(16, Math.round(size))
  return `https://github.com/${encodeURIComponent(login)}.png?size=${px}`
}

export function githubProfileUrl(login: string): string {
  return `https://github.com/${encodeURIComponent(login)}`
}

export function initialsFor(name: string): string {
  const trimmed = name.trim()
  if (!trimmed) return '?'
  const parts = trimmed.split(/[\s_-]+/).filter(Boolean)
  if (parts.length >= 2) {
    return `${parts[0]![0] ?? ''}${parts[1]![0] ?? ''}`.toUpperCase()
  }
  return Array.from(trimmed).slice(0, 2).join('').toUpperCase()
}

export function resolveChatIdentity(id: string): ChatIdentity {
  const hue = hueForId(id)
  if (id === 'system') {
    return { id, kind: 'system', displayName: 'Project OS', hue }
  }
  if (id === GITHUB_BOT_ID) {
    return { id, kind: 'bot', displayName: 'GitHub', hue: 250 }
  }
  const person = personById(id)
  if (person) {
    if (person.isAgent) {
      return {
        id,
        kind: 'agent',
        displayName: person.displayName,
        agentRoleLabel: undefined,
        hue,
      }
    }
    const isSelf = person.isSelf || id === SELF_PERSON_ID
    return {
      id,
      kind: isSelf ? 'self' : 'human',
      displayName: person.displayName,
      // Mock "you" is not a real GitHub account; never fetch an avatar for self.
      githubLogin: isSelf ? undefined : person.githubLogin,
      roleTag: person.roleTags[0],
      hue,
    }
  }
  const agent = agentById(id)
  if (agent) {
    return {
      id,
      kind: 'agent',
      displayName: agent.displayName,
      agentRoleLabel: agent.roleLabel,
      hue,
    }
  }
  return { id, kind: 'human', displayName: id, hue }
}
