import { Bot, GitPullRequest, Hash, Inbox, Sparkles, Users } from 'lucide-react'
import GithubIcon from '../ui/GithubIcon'
import {
  GITHUB_BOT_ID,
  githubAvatarUrl,
  initialsFor,
  resolveChatIdentity,
  type ChatIdentity,
} from '../../notifications/chatIdentity'
import type { ChatThread } from '../../notifications/collaborationChatTypes'
import Avatar, { type AvatarStatus } from '../ui/Avatar'

interface Props {
  /** Participant id (person / agent / "system") or an already-resolved identity. */
  participant: string | ChatIdentity
  size?: number
  className?: string
  /** Presence dot (agents: busy while they hold queued/running tasks). */
  status?: AvatarStatus
}

/** Participant avatar: GitHub photo for humans, bot glyph for agents, mark for system. */
export default function ChatAvatar({ participant, size = 28, className, status }: Props) {
  const identity = typeof participant === 'string' ? resolveChatIdentity(participant) : participant
  const glyph = Math.round(size * 0.55)

  if (identity.kind === 'agent') {
    return (
      <Avatar
        name={identity.displayName}
        hue={identity.hue}
        size={size}
        className={className}
        status={status}
        icon={<Bot size={glyph} strokeWidth={1.75} aria-hidden />}
      />
    )
  }
  if (identity.kind === 'bot') {
    return (
      <Avatar
        name={identity.displayName}
        hue={identity.hue}
        size={size}
        className={className}
        icon={
          identity.id === GITHUB_BOT_ID ? (
            <GithubIcon size={glyph} aria-hidden />
          ) : (
            <GitPullRequest size={glyph} strokeWidth={1.75} aria-hidden />
          )
        }
      />
    )
  }
  if (identity.kind === 'system') {
    return (
      <Avatar
        name={identity.displayName}
        hue={220}
        size={size}
        className={className}
        icon={<Sparkles size={glyph} strokeWidth={1.75} aria-hidden />}
      />
    )
  }
  return (
    <Avatar
      name={identity.displayName}
      src={identity.githubLogin ? githubAvatarUrl(identity.githubLogin, size * 2) : undefined}
      hue={identity.hue}
      size={size}
      className={className}
      initials={initialsFor(identity.displayName)}
    />
  )
}

/** Channel / squad tile used where a conversation has no single owner. */
export function ChatSpaceAvatar({
  kind,
  title,
  size = 28,
  className,
}: {
  kind: 'channel' | 'squad' | 'work'
  title: string
  size?: number
  className?: string
}) {
  const glyph = Math.round(size * 0.52)
  return (
    <Avatar
      name={title}
      shape="square"
      hue={kind === 'channel' ? 215 : kind === 'squad' ? 150 : 35}
      size={size}
      className={className}
      icon={
        kind === 'channel' ? (
          <Hash size={glyph} strokeWidth={1.75} aria-hidden />
        ) : kind === 'squad' ? (
          <Users size={glyph} strokeWidth={1.75} aria-hidden />
        ) : (
          <Inbox size={glyph} strokeWidth={1.75} aria-hidden />
        )
      }
    />
  )
}

/** Avatar for a whole thread: the counterpart in a DM, otherwise a space tile. */
export function ChatThreadAvatar({
  thread,
  size = 28,
  className,
  status,
}: {
  thread: Pick<ChatThread, 'kind' | 'title' | 'agentId' | 'personId'>
  size?: number
  className?: string
  status?: AvatarStatus
}) {
  if (thread.kind === 'channel' || thread.kind === 'squad' || thread.kind === 'work') {
    return <ChatSpaceAvatar kind={thread.kind} title={thread.title} size={size} className={className} />
  }
  const counterpart = thread.agentId ?? thread.personId
  if (!counterpart) {
    return <ChatSpaceAvatar kind="work" title={thread.title} size={size} className={className} />
  }
  return <ChatAvatar participant={counterpart} size={size} className={className} status={status} />
}
