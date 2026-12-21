import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { ChevronDown, ChevronUp, PanelRight, Pin, Search, Sparkles, Users, X } from 'lucide-react'
import { isThreadCaptureEnabled } from '../../../../services/reminder-graph/chat-digest.js'
import { useI18n } from '../../i18n'
import { resolveChatIdentity } from '../../notifications/chatIdentity'
import { extractMentionedIds } from '../../notifications/chatMentions'
import {
  agentById,
  buildChatDirectory,
  channelById,
  installedAgents,
  SELF_PERSON_ID,
  MOCK_PEOPLE,
} from '../../notifications/collaborationDirectory'
import type {
  ChatMessage,
  ChatThread,
  DirectoryLens,
  DirectoryNode,
} from '../../notifications/collaborationChatTypes'
import { useChatSessionStore } from '../../state/chatSessionStore'
import { useCollaborationChatStore } from '../../state/collaborationChatStore'
import { useTeamBoardStore } from '../../state/teamBoardStore'
import Avatar, { type AvatarStatus } from '../ui/Avatar'
import Button from '../ui/Button'
import Checkbox from '../ui/Checkbox'
import TextArea from '../ui/TextArea'
import TextInput from '../ui/TextInput'
import ChatAvatar, { ChatSpaceAvatar, ChatThreadAvatar } from './ChatAvatar'
import ChatComposer from './ChatComposer'
import ChatContextRail from './ChatContextRail'
import ChatTranscript from './ChatTranscript'
import styles from './CollaborationChatPanel.module.css'

const LENSES: DirectoryLens[] = ['repo', 'org', 'role', 'agents', 'direct']
const HEADER_STACK_LIMIT = 4

function formatListTime(at: number, locale: string): string {
  try {
    const date = new Date(at)
    const sameDay = date.toDateString() === new Date().toDateString()
    return new Intl.DateTimeFormat(
      locale,
      sameDay ? { hour: 'numeric', minute: '2-digit' } : { month: 'numeric', day: 'numeric' },
    ).format(date)
  } catch {
    return ''
  }
}

function firstLine(text: string): string {
  return text.split('\n').find((line) => line.trim())?.trim() ?? ''
}

function NodeAvatar({
  node,
  agentStatus,
}: {
  node: DirectoryNode
  agentStatus: (agentId: string) => AvatarStatus
}) {
  const participant = node.agentId ?? node.personId
  if (participant) {
    return (
      <ChatAvatar
        participant={participant}
        size={36}
        status={node.agentId ? agentStatus(node.agentId) : undefined}
      />
    )
  }
  if (node.kind === 'squad') return <ChatSpaceAvatar kind="squad" title={node.label} size={36} />
  if (node.kind === 'queue') return <ChatSpaceAvatar kind="work" title={node.label} size={36} />
  return <ChatSpaceAvatar kind="channel" title={node.label} size={36} />
}

export default function CollaborationChatPanel() {
  const { ts, locale } = useI18n()
  const intlLocale = locale === 'zh' ? 'zh-CN' : 'en-US'
  const lens = useCollaborationChatStore((s) => s.lens)
  const threads = useCollaborationChatStore((s) => s.threads)
  const messages = useCollaborationChatStore((s) => s.messages)
  const tasks = useCollaborationChatStore((s) => s.tasks)
  const activeThreadId = useCollaborationChatStore((s) => s.activeThreadId)
  const unreadMarkers = useCollaborationChatStore((s) => s.unreadMarkers)
  const typing = useCollaborationChatStore((s) => s.typing)
  const setLens = useCollaborationChatStore((s) => s.setLens)
  const openThread = useCollaborationChatStore((s) => s.openThread)
  const sendMessage = useCollaborationChatStore((s) => s.sendMessage)
  const createSquad = useCollaborationChatStore((s) => s.createSquad)
  const assignTask = useCollaborationChatStore((s) => s.assignTask)
  const advanceTask = useCollaborationChatStore((s) => s.advanceTask)
  const retryMessage = useCollaborationChatStore((s) => s.retryMessage)
  const toggleReaction = useCollaborationChatStore((s) => s.toggleReaction)
  const pinMessage = useCollaborationChatStore((s) => s.pinMessage)
  const setGithubGraphOpen = useChatSessionStore((s) => s.setGithubGraphOpen)
  const threadPolicies = useTeamBoardStore((s) => s.document.threadPolicies)
  const digestSchedule = useTeamBoardStore((s) => s.document.schedule)
  const setThreadCaptureEnabled = useTeamBoardStore((s) => s.setThreadCaptureEnabled)

  const [drafts, setDrafts] = useState<Record<string, string>>({})
  const [contextOpen, setContextOpen] = useState(false)
  const [squadOpen, setSquadOpen] = useState(false)
  const [squadTitle, setSquadTitle] = useState('')
  const [squadGoal, setSquadGoal] = useState('')
  const [squadMembers, setSquadMembers] = useState<string[]>([
    'agent_fe_specialist',
    'agent_be_specialist',
  ])
  const [taskOpen, setTaskOpen] = useState(false)
  const [taskTitle, setTaskTitle] = useState('')
  const [taskAssignee, setTaskAssignee] = useState('agent_fe_specialist')
  const [taskBody, setTaskBody] = useState('')
  const [replyTo, setReplyTo] = useState<ChatMessage | null>(null)
  const [focusNonce, setFocusNonce] = useState(0)
  const [jump, setJump] = useState<{ id: string; nonce: number } | undefined>()
  const [searchOpen, setSearchOpen] = useState(false)
  const [searchQuery, setSearchQuery] = useState('')
  const [matchIndex, setMatchIndex] = useState(0)
  const [sidebarQuery, setSidebarQuery] = useState('')

  // Reply target and in-thread search are scoped to one conversation.
  useEffect(() => {
    setReplyTo(null)
    setSearchOpen(false)
    setSearchQuery('')
    setTaskOpen(false)
  }, [activeThreadId])

  const draft = activeThreadId ? (drafts[activeThreadId] ?? '') : ''
  const setDraft = useCallback(
    (value: string) => {
      if (!activeThreadId) return
      setDrafts((prev) => ({ ...prev, [activeThreadId]: value }))
    },
    [activeThreadId],
  )

  const nodes = useMemo(() => buildChatDirectory(lens, threads), [lens, threads])
  const activeThread = threads.find((thread) => thread.id === activeThreadId) ?? null

  // The composer dock floats over the transcript, so the transcript reserves its live height.
  const threadRef = useRef<HTMLElement>(null)
  const dockRef = useRef<HTMLDivElement>(null)
  const hasActiveThread = Boolean(activeThread)
  useLayoutEffect(() => {
    const thread = threadRef.current
    const dock = dockRef.current
    if (!thread || !dock) return
    const sync = () => thread.style.setProperty('--chat-dock-h', `${dock.offsetHeight}px`)
    sync()
    if (typeof ResizeObserver === 'undefined') return
    const observer = new ResizeObserver(sync)
    observer.observe(dock)
    return () => observer.disconnect()
  }, [hasActiveThread])

  const threadMessages = useMemo(
    () => messages.filter((message) => message.threadId === activeThreadId),
    [messages, activeThreadId],
  )
  const pinnedMessage = activeThread?.pinnedMessageId
    ? threadMessages.find((message) => message.id === activeThread.pinnedMessageId)
    : undefined
  const lastByThread = useMemo(() => {
    const map = new Map<string, ChatMessage>()
    for (const message of messages) {
      const current = map.get(message.threadId)
      if (!current || message.createdAt >= current.createdAt) map.set(message.threadId, message)
    }
    return map
  }, [messages])

  const assignable = useMemo(() => {
    if (!activeThread) return installedAgents()
    const ids = new Set(activeThread.memberIds)
    const agents = installedAgents().filter(
      (agent) => ids.has(agent.id) || activeThread.agentId === agent.id,
    )
    return agents.length > 0 ? agents : installedAgents()
  }, [activeThread])

  const jumpTo = useCallback((id: string) => {
    setJump((current) => ({ id, nonce: (current?.nonce ?? 0) + 1 }))
  }, [])

  const onSend = () => {
    if (!activeThreadId) return
    const text = draft.trim()
    if (!text) return
    // `/task <title>` assigns to the @-mentioned agent, else the first assignable agent.
    const slash = /^\/task\s+([\s\S]+)$/.exec(text)
    if (slash) {
      const title = slash[1]!.trim()
      const mentioned = extractMentionedIds(title).find((id) => Boolean(agentById(id)))
      assignTask({
        threadId: activeThreadId,
        title,
        body: title,
        assigneeId: mentioned ?? assignable[0]?.id ?? 'agent_fe_specialist',
      })
    } else {
      sendMessage(activeThreadId, draft, replyTo ? { replyToId: replyTo.id } : undefined)
    }
    setDraft('')
    setReplyTo(null)
  }

  const startReply = (message: ChatMessage) => {
    setReplyTo(message)
    setFocusNonce((n) => n + 1)
  }

  const makeTaskFrom = (message: ChatMessage) => {
    setTaskAssignee(assignable[0]?.id ?? 'agent_fe_specialist')
    setTaskTitle(firstLine(message.body).slice(0, 120))
    setTaskBody(message.body)
    setTaskOpen(true)
  }

  // ── In-thread search ───────────────────────────────────
  const matches = useMemo(() => {
    const q = searchQuery.trim().toLowerCase()
    if (!searchOpen || !q) return []
    return threadMessages
      .filter((message) => `${message.cardTitle ?? ''}\n${message.body}`.toLowerCase().includes(q))
      .sort((a, b) => a.createdAt - b.createdAt)
  }, [searchOpen, searchQuery, threadMessages])
  const activeMatch = matches[Math.min(matchIndex, matches.length - 1)]

  useEffect(() => {
    // New query: start at the most recent hit.
    setMatchIndex(Math.max(0, matches.length - 1))
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [searchQuery, searchOpen, activeThreadId])

  useEffect(() => {
    if (searchOpen && activeMatch) jumpTo(activeMatch.id)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeMatch?.id])

  const stepMatch = (delta: number) => {
    if (matches.length === 0) return
    setMatchIndex((index) => (index + delta + matches.length) % matches.length)
  }

  const agentStatus = (agentId: string): AvatarStatus =>
    tasks.some(
      (task) =>
        task.assigneeId === agentId && (task.status === 'queued' || task.status === 'running'),
    )
      ? 'busy'
      : 'online'

  const toggleMember = (id: string) => {
    setSquadMembers((prev) =>
      prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id],
    )
  }

  const submitSquad = () => {
    createSquad({
      title: squadTitle || ts('notificationCenter.chat.defaultSquadTitle'),
      goal: squadGoal,
      memberIds: squadMembers,
      linkedRepoKey: 'acme/app-web',
    })
    setSquadOpen(false)
    setSquadTitle('')
    setSquadGoal('')
  }

  const submitTask = () => {
    if (!activeThreadId) return
    assignTask({
      threadId: activeThreadId,
      title: taskTitle || draft || ts('notificationCenter.chat.defaultTaskTitle'),
      body: taskBody.trim() || draft.trim() || taskTitle,
      assigneeId: taskAssignee,
    })
    setTaskOpen(false)
    setTaskTitle('')
    setTaskBody('')
    if (!taskBody) setDraft('')
  }

  const nodePreview = (node: DirectoryNode): { text: string; draft: boolean } => {
    if (!node.threadId) return { text: '', draft: false }
    const pending = drafts[node.threadId]?.trim()
    if (pending) {
      return {
        text: `${ts('notificationCenter.chat.draftPrefix')}: ${firstLine(pending)}`,
        draft: true,
      }
    }
    const last = lastByThread.get(node.threadId)
    if (last) {
      const text = firstLine(last.cardTitle && last.kind !== 'text' ? last.cardTitle : last.body)
      const shared = node.kind === 'channel' || node.kind === 'squad' || node.kind === 'queue'
      if (last.authorId === SELF_PERSON_ID) {
        return { text: `${ts('notificationCenter.chat.youPrefix')}: ${text}`, draft: false }
      }
      if (shared) {
        return { text: `${resolveChatIdentity(last.authorId).displayName}: ${text}`, draft: false }
      }
      return { text, draft: false }
    }
    // No messages yet: fall back to who / what this conversation is.
    if (node.agentId) return { text: agentById(node.agentId)?.roleLabel ?? '', draft: false }
    if (node.personId) {
      const identity = resolveChatIdentity(node.personId)
      return {
        text: identity.roleTag ? ts(`notificationCenter.chat.role.${identity.roleTag}`) : '',
        draft: false,
      }
    }
    if (node.channelId) {
      const count = channelById(node.channelId)?.memberIds.length ?? 0
      return { text: ts('notificationCenter.chat.membersCount', { count }), draft: false }
    }
    return { text: '', draft: false }
  }

  const visibleNodes = (() => {
    const q = sidebarQuery.trim().toLowerCase()
    if (!q) return nodes
    return nodes.filter((node) => {
      if (!node.threadId) return false
      const label = node.labelKey ? ts(`notificationCenter.chat.${node.labelKey}`) : node.label
      return `${label} ${nodePreview(node).text}`.toLowerCase().includes(q)
    })
  })()

  const headerSubtitle = (thread: ChatThread): string => {
    const parts: string[] = []
    if (thread.kind === 'dm') {
      const counterpart = thread.agentId ?? thread.personId
      if (thread.agentId) {
        const agent = agentById(thread.agentId)
        parts.push(
          ts('notificationCenter.chat.agentBadge'),
          ...(agent ? [`${agent.roleLabel} · ${agent.departmentLabel}`] : []),
        )
      } else if (counterpart) {
        const identity = resolveChatIdentity(counterpart)
        if (identity.githubLogin) parts.push(`@${identity.githubLogin}`)
        if (identity.roleTag) parts.push(ts(`notificationCenter.chat.role.${identity.roleTag}`))
      }
    } else if (thread.kind === 'work') {
      parts.push(ts('notificationCenter.chat.workContext'))
    } else {
      if (thread.kind === 'squad') parts.push(ts('notificationCenter.chat.squadBadge'))
      parts.push(ts('notificationCenter.chat.membersCount', { count: thread.memberIds.length }))
    }
    if (thread.repoKey) parts.push(thread.repoKey)
    return parts.join(' · ')
  }

  const stackIds = activeThread
    ? activeThread.memberIds.filter((id) => id !== SELF_PERSON_ID)
    : []

  return (
    <div className={`${styles.mailbox} ${contextOpen ? styles.contextOpen : ''}`}>
      <nav className={styles.sidebar} aria-label={ts('notificationCenter.chat.sidebarLabel')}>
        <div className={styles.lensRow} role="tablist" aria-label={ts('notificationCenter.chat.lensLabel')}>
          {LENSES.map((item) => (
            <button
              key={item}
              type="button"
              role="tab"
              aria-selected={lens === item}
              className={`${styles.lensBtn} ${lens === item ? styles.lensBtnOn : ''}`}
              onClick={() => setLens(item)}
            >
              {ts(`notificationCenter.chat.lens.${item}`)}
            </button>
          ))}
        </div>
        <div className={styles.sidebarTools}>
          <div className={styles.sidebarSearch}>
            <Search size={13} strokeWidth={1.75} aria-hidden />
            <input
              className={styles.sidebarSearchInput}
              value={sidebarQuery}
              placeholder={ts('notificationCenter.chat.sidebarSearchPlaceholder')}
              aria-label={ts('notificationCenter.chat.sidebarSearchPlaceholder')}
              onChange={(event) => setSidebarQuery(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === 'Escape') setSidebarQuery('')
              }}
            />
          </div>
          <button
            type="button"
            className={styles.sidebarAddBtn}
            aria-label={ts('notificationCenter.chat.newSquad')}
            title={ts('notificationCenter.chat.newSquad')}
            onClick={() => setSquadOpen(true)}
          >
            <Users size={15} strokeWidth={1.75} aria-hidden />
          </button>
        </div>
        <ul className={styles.sidebarList}>
          {visibleNodes.length === 0 ? (
            <li>
              <p className={styles.groupLabel}>{ts('notificationCenter.chat.sidebarSearchEmpty')}</p>
            </li>
          ) : null}
          {visibleNodes.map((node) => {
            const selected = Boolean(node.threadId && node.threadId === activeThreadId)
            if (!node.threadId) {
              return (
                <li key={node.id}>
                  <p
                    className={node.kind === 'section' ? styles.sectionLabel : styles.groupLabel}
                    style={{ paddingLeft: 8 + node.depth * 12 }}
                  >
                    {node.labelKey
                      ? ts(`notificationCenter.chat.${node.labelKey}`)
                      : node.label}
                  </p>
                </li>
              )
            }
            const preview = nodePreview(node)
            const last = lastByThread.get(node.threadId)
            const label = node.labelKey ? ts(`notificationCenter.chat.${node.labelKey}`) : node.label
            return (
              <li key={node.id}>
                <button
                  type="button"
                  className={`${styles.sidebarItem} ${selected ? styles.sidebarItemSelected : ''} ${
                    node.unread ? styles.sidebarItemUnread : ''
                  }`}
                  style={{ paddingLeft: 8 + node.depth * 12 }}
                  aria-current={selected ? 'true' : undefined}
                  onClick={() => openThread(node.threadId!)}
                >
                  <NodeAvatar node={node} agentStatus={agentStatus} />
                  <span className={styles.itemMain}>
                    <span className={styles.itemTop}>
                      <span className={styles.sidebarLabel}>{label}</span>
                      {last ? (
                        <time className={styles.itemTime} dateTime={new Date(last.createdAt).toISOString()}>
                          {formatListTime(last.createdAt, intlLocale)}
                        </time>
                      ) : null}
                    </span>
                    <span className={styles.itemBottom}>
                      <span
                        className={`${styles.itemPreview} ${preview.draft ? styles.itemDraft : ''}`}
                      >
                        {preview.text}
                      </span>
                      {node.unread ? (
                        <span
                          className={styles.badge}
                          aria-label={`${node.unread}`}
                        >
                          {node.unread}
                        </span>
                      ) : null}
                    </span>
                  </span>
                </button>
              </li>
            )
          })}
        </ul>
      </nav>

      <section ref={threadRef} className={styles.thread} aria-label={ts('notificationCenter.chat.threadLabel')}>
        {activeThread ? (
          <>
            <header className={styles.threadHeader}>
              <span className={styles.headerAvatar}>
                <ChatThreadAvatar
                  thread={activeThread}
                  size={32}
                  status={activeThread.agentId ? agentStatus(activeThread.agentId) : undefined}
                />
              </span>
              <div className={styles.threadHeading}>
                <h3 className={styles.threadTitle}>{activeThread.title}</h3>
                <p className={styles.threadSub}>{headerSubtitle(activeThread)}</p>
              </div>
              {activeThread.kind === 'channel' || activeThread.kind === 'squad' ? (
                <div
                  className={styles.memberStack}
                  role="img"
                  aria-label={ts('notificationCenter.chat.membersCount', {
                    count: activeThread.memberIds.length,
                  })}
                >
                  {stackIds.slice(0, HEADER_STACK_LIMIT).map((id) => (
                    <ChatAvatar key={id} participant={id} size={22} className={styles.stackAvatar} />
                  ))}
                  {stackIds.length > HEADER_STACK_LIMIT ? (
                    <Avatar
                      name="more"
                      size={22}
                      hue={220}
                      initials={`+${stackIds.length - HEADER_STACK_LIMIT}`}
                      className={styles.stackAvatar}
                    />
                  ) : null}
                </div>
              ) : null}
              {!activeThread.agentId ? (() => {
                const enabled = isThreadCaptureEnabled(
                  {
                    id: activeThread.id,
                    kind: activeThread.kind,
                    isAgentThread: Boolean(activeThread.agentId),
                  },
                  threadPolicies,
                  digestSchedule,
                )
                return (
                  <button
                    type="button"
                    className={`${styles.digestToggle} ${enabled ? styles.digestToggleOn : ''}`}
                    aria-pressed={enabled}
                    title={`${ts('teamBoard.threadToggle.tooltip')} · ${
                      enabled ? ts('teamBoard.threadToggle.on') : ts('teamBoard.threadToggle.off')
                    }`}
                    aria-label={`${ts('teamBoard.threadToggle.tooltip')}: ${
                      enabled ? ts('teamBoard.threadToggle.on') : ts('teamBoard.threadToggle.off')
                    }`}
                    onClick={() => void setThreadCaptureEnabled(activeThread.id, !enabled)}
                  >
                    <Sparkles size={14} strokeWidth={1.75} aria-hidden />
                  </button>
                )
              })() : null}
              <button
                type="button"
                className={styles.headerBtn}
                aria-pressed={searchOpen}
                aria-label={ts('notificationCenter.chat.searchOpen')}
                title={ts('notificationCenter.chat.searchOpen')}
                onClick={() => {
                  setSearchOpen((open) => !open)
                  setSearchQuery('')
                }}
              >
                <Search size={14} strokeWidth={1.75} aria-hidden />
              </button>
              <button
                type="button"
                className={styles.contextToggle}
                aria-pressed={contextOpen}
                aria-label={ts('notificationCenter.chat.contextToggle')}
                title={ts('notificationCenter.chat.contextToggle')}
                onClick={() => setContextOpen((open) => !open)}
              >
                <PanelRight size={14} strokeWidth={1.75} aria-hidden />
              </button>
            </header>
            {searchOpen ? (
              <div className={styles.searchBar} role="search">
                <Search size={13} strokeWidth={1.75} aria-hidden />
                <input
                  autoFocus
                  className={styles.searchInput}
                  value={searchQuery}
                  placeholder={ts('notificationCenter.chat.searchPlaceholder')}
                  aria-label={ts('notificationCenter.chat.searchPlaceholder')}
                  onChange={(event) => setSearchQuery(event.target.value)}
                  onKeyDown={(event) => {
                    if (event.nativeEvent.isComposing) return
                    if (event.key === 'Escape') {
                      setSearchOpen(false)
                      setSearchQuery('')
                    } else if (event.key === 'Enter') {
                      event.preventDefault()
                      stepMatch(event.shiftKey ? 1 : -1)
                    }
                  }}
                />
                <span className={styles.searchCount} aria-live="polite">
                  {searchQuery.trim()
                    ? matches.length > 0
                      ? ts('notificationCenter.chat.searchCount', {
                          current: Math.min(matchIndex, matches.length - 1) + 1,
                          total: matches.length,
                        })
                      : ts('notificationCenter.chat.searchNone')
                    : ''}
                </span>
                <button
                  type="button"
                  className={styles.headerBtn}
                  disabled={matches.length === 0}
                  aria-label={ts('notificationCenter.chat.searchPrev')}
                  onClick={() => stepMatch(-1)}
                >
                  <ChevronUp size={14} strokeWidth={1.75} aria-hidden />
                </button>
                <button
                  type="button"
                  className={styles.headerBtn}
                  disabled={matches.length === 0}
                  aria-label={ts('notificationCenter.chat.searchNext')}
                  onClick={() => stepMatch(1)}
                >
                  <ChevronDown size={14} strokeWidth={1.75} aria-hidden />
                </button>
                <button
                  type="button"
                  className={styles.headerBtn}
                  aria-label={ts('notificationCenter.chat.searchClose')}
                  onClick={() => {
                    setSearchOpen(false)
                    setSearchQuery('')
                  }}
                >
                  <X size={14} strokeWidth={1.75} aria-hidden />
                </button>
              </div>
            ) : null}
            {pinnedMessage ? (
              <div className={styles.pinBar}>
                <button
                  type="button"
                  className={styles.pinJump}
                  onClick={() => jumpTo(pinnedMessage.id)}
                  aria-label={ts('notificationCenter.chat.pinnedJump')}
                >
                  <Pin size={12} strokeWidth={1.75} aria-hidden />
                  <span className={styles.pinAuthor}>
                    {resolveChatIdentity(pinnedMessage.authorId).displayName}
                  </span>
                  <span className={styles.pinText}>{firstLine(pinnedMessage.cardTitle ?? pinnedMessage.body)}</span>
                </button>
                <button
                  type="button"
                  className={styles.headerBtn}
                  aria-label={ts('notificationCenter.chat.unpin')}
                  title={ts('notificationCenter.chat.unpin')}
                  onClick={() => pinMessage(activeThread.id, null)}
                >
                  <X size={13} strokeWidth={1.75} aria-hidden />
                </button>
              </div>
            ) : null}
            <ChatTranscript
              thread={activeThread}
              messages={threadMessages}
              tasks={tasks}
              unreadMarker={unreadMarkers[activeThread.id]}
              typingIds={typing[activeThread.id]}
              jumpTo={jump}
              highlight={searchOpen ? searchQuery : undefined}
              activeMatchId={searchOpen ? activeMatch?.id : undefined}
              onAdvanceTask={advanceTask}
              onReply={startReply}
              onToggleReaction={toggleReaction}
              onPin={(id) => pinMessage(activeThread.id, id)}
              onMakeTask={makeTaskFrom}
              onRetry={retryMessage}
              onOpenGraph={() => setGithubGraphOpen(true)}
            />
            <div ref={dockRef} className={styles.dock}>
            {taskOpen ? (
              <div className={styles.inlinePanel}>
                <TextInput
                  size="sm"
                  fieldClassName={styles.contextField}
                  value={taskTitle}
                  placeholder={ts('notificationCenter.chat.taskTitlePlaceholder')}
                  onChange={(event) => setTaskTitle(event.target.value)}
                />
                <label className={styles.selectField}>
                  <span>{ts('notificationCenter.chat.taskAssignee')}</span>
                  <select
                    className={styles.select}
                    value={taskAssignee}
                    onChange={(event) => setTaskAssignee(event.target.value)}
                  >
                    {assignable.map((agent) => (
                      <option key={agent.id} value={agent.id}>
                        {agent.displayName} · {agent.roleLabel}
                      </option>
                    ))}
                  </select>
                </label>
                <div className={styles.inlineActions}>
                  <Button type="button" variant="ghost" size="sm" onClick={() => setTaskOpen(false)}>
                    {ts('notificationCenter.chat.contextCancel')}
                  </Button>
                  <Button type="button" variant="secondary" size="sm" onClick={submitTask}>
                    {ts('notificationCenter.chat.assignTaskConfirm')}
                  </Button>
                </div>
              </div>
            ) : null}
            <ChatComposer
              threadId={activeThread.id}
              memberIds={activeThread.memberIds}
              value={draft}
              onChange={setDraft}
              replyTo={replyTo}
              onCancelReply={() => setReplyTo(null)}
              focusNonce={focusNonce}
              onSend={onSend}
              onAssignTask={() => {
                setTaskAssignee(assignable[0]?.id ?? 'agent_fe_specialist')
                setTaskTitle(draft)
                setTaskBody('')
                setTaskOpen(true)
              }}
            />
            </div>
          </>
        ) : (
          <p className={styles.empty}>{ts('notificationCenter.chat.pickThread')}</p>
        )}
      </section>

      <ChatContextRail thread={activeThread} />

      {squadOpen ? (
        <div className={styles.modalBackdrop} role="presentation" onClick={() => setSquadOpen(false)}>
          <div
            className={styles.modal}
            role="dialog"
            aria-label={ts('notificationCenter.chat.newSquad')}
            onClick={(event) => event.stopPropagation()}
          >
            <h3 className={styles.modalTitle}>{ts('notificationCenter.chat.newSquad')}</h3>
            <TextInput
              size="sm"
              label={ts('notificationCenter.chat.squadName')}
              value={squadTitle}
              placeholder={ts('notificationCenter.chat.defaultSquadTitle')}
              onChange={(event) => setSquadTitle(event.target.value)}
            />
            <TextArea
              size="sm"
              resize="none"
              rows={3}
              label={ts('notificationCenter.chat.squadGoal')}
              value={squadGoal}
              placeholder={ts('notificationCenter.chat.squadGoalPlaceholder')}
              onChange={(event) => setSquadGoal(event.target.value)}
            />
            <p className={styles.modalSection}>{ts('notificationCenter.chat.pickAgents')}</p>
            <div className={styles.memberPicker}>
              {installedAgents().map((agent) => (
                <label key={agent.id} className={styles.memberPick}>
                  <Checkbox
                    checked={squadMembers.includes(agent.id)}
                    aria-label={agent.displayName}
                    onCheckedChange={() => toggleMember(agent.id)}
                  />
                  <ChatAvatar participant={agent.id} size={24} />
                  <span>
                    {agent.displayName}
                    <small>
                      {agent.roleLabel} · {agent.departmentLabel}
                    </small>
                  </span>
                </label>
              ))}
            </div>
            <p className={styles.modalSection}>{ts('notificationCenter.chat.pickHumans')}</p>
            <div className={styles.memberPicker}>
              {MOCK_PEOPLE.filter((person) => !person.isSelf && !person.isAgent).map((person) => (
                <label key={person.id} className={styles.memberPick}>
                  <Checkbox
                    checked={squadMembers.includes(person.id)}
                    aria-label={person.displayName}
                    onCheckedChange={() => toggleMember(person.id)}
                  />
                  <ChatAvatar participant={person.id} size={24} />
                  <span>
                    {person.displayName}
                    {person.githubLogin ? <small>@{person.githubLogin}</small> : null}
                  </span>
                </label>
              ))}
            </div>
            <div className={styles.inlineActions}>
              <Button type="button" variant="ghost" size="sm" onClick={() => setSquadOpen(false)}>
                {ts('notificationCenter.chat.contextCancel')}
              </Button>
              <Button
                type="button"
                variant="secondary"
                size="sm"
                onClick={submitSquad}
                disabled={squadMembers.length === 0}
              >
                {ts('notificationCenter.chat.createSquad')}
              </Button>
            </div>
          </div>
        </div>
      ) : null}
    </div>
  )
}
