import { resolveChatIdentity } from './chatIdentity'
import { installedAgents, listPeople, personById, SELF_PERSON_ID } from './collaborationDirectory'

export interface MentionCandidate {
  id: string
  /** What follows the "@" (GitHub login for people, slug for specialist agents). */
  handle: string
  displayName: string
  kind: 'human' | 'agent'
  githubLogin?: string
  roleLabel?: string
}

export function slugForName(name: string): string {
  return name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
}

function allCandidates(): MentionCandidate[] {
  const people = listPeople().filter((person) => !person.isSelf && person.githubLogin).map(
    (person): MentionCandidate => ({
      id: person.id,
      handle: person.githubLogin!,
      displayName: person.displayName,
      kind: person.isAgent ? 'agent' : 'human',
      githubLogin: person.isAgent ? undefined : person.githubLogin,
    }),
  )
  const agents = installedAgents().map(
    (agent): MentionCandidate => ({
      id: agent.id,
      handle: slugForName(agent.displayName),
      displayName: agent.displayName,
      kind: 'agent',
      roleLabel: agent.roleLabel,
    }),
  )
  return [...people, ...agents]
}

/**
 * Who can be @-mentioned in a thread: its members plus every installed specialist agent
 * (mentioning an agent in a channel is how you pull it into the conversation).
 */
export function mentionCandidates(memberIds: string[]): MentionCandidate[] {
  const members = new Set(memberIds)
  const candidates = allCandidates()
  const inThread = candidates.filter((candidate) => members.has(candidate.id))
  const extraAgents = candidates.filter(
    (candidate) => candidate.kind === 'agent' && !members.has(candidate.id) && candidate.roleLabel,
  )
  return [...inThread, ...extraAgents]
}

export function candidateForHandle(handle: string): MentionCandidate | undefined {
  const lower = handle.toLowerCase()
  return allCandidates().find((candidate) => candidate.handle.toLowerCase() === lower)
}

export const MENTION_PATTERN = /(?<![\w@/])@([A-Za-z0-9][A-Za-z0-9-]{0,38})/g

/** Participant ids mentioned in a message body, in order, de-duplicated. */
export function extractMentionedIds(body: string): string[] {
  const ids: string[] = []
  for (const match of body.matchAll(MENTION_PATTERN)) {
    const candidate = candidateForHandle(match[1]!)
    if (candidate && !ids.includes(candidate.id)) ids.push(candidate.id)
  }
  return ids
}

/** True when the body @-mentions the local user (by GitHub login or display name slug). */
export function mentionsSelf(body: string): boolean {
  const self = personById(SELF_PERSON_ID)
  const handles = new Set(
    [self?.githubLogin, self?.displayName ? slugForName(self.displayName) : undefined]
      .filter((value): value is string => Boolean(value))
      .map((value) => value.toLowerCase()),
  )
  for (const match of body.matchAll(MENTION_PATTERN)) {
    if (handles.has(match[1]!.toLowerCase())) return true
  }
  return false
}

export interface MentionQuery {
  /** Index of the "@" in the text. */
  start: number
  query: string
}

/** The "@query" token that ends exactly at the caret, if any. */
export function findMentionQuery(text: string, caret: number): MentionQuery | null {
  const before = text.slice(0, caret)
  const match = /(?:^|[\s(])@([A-Za-z0-9-]*)$/.exec(before)
  if (!match) return null
  const query = match[1] ?? ''
  return { start: caret - query.length - 1, query }
}

export function filterMentionCandidates(
  candidates: MentionCandidate[],
  query: string,
  limit = 6,
): MentionCandidate[] {
  const q = query.toLowerCase()
  if (!q) return candidates.slice(0, limit)
  const scored = candidates
    .map((candidate) => {
      const handle = candidate.handle.toLowerCase()
      const name = candidate.displayName.toLowerCase()
      const score = handle.startsWith(q) ? 0 : name.startsWith(q) ? 1 : handle.includes(q) || name.includes(q) ? 2 : -1
      return { candidate, score }
    })
    .filter((item) => item.score >= 0)
    .sort((a, b) => a.score - b.score)
  return scored.slice(0, limit).map((item) => item.candidate)
}

export function applyMention(
  text: string,
  mention: MentionQuery,
  caret: number,
  handle: string,
): { text: string; caret: number } {
  const inserted = `@${handle} `
  const next = `${text.slice(0, mention.start)}${inserted}${text.slice(caret)}`
  return { text: next, caret: mention.start + inserted.length }
}

/** Convenience for tests / UI: display info for a mention handle, or undefined if unknown. */
export function identityForHandle(handle: string) {
  const candidate = candidateForHandle(handle)
  return candidate ? resolveChatIdentity(candidate.id) : undefined
}
