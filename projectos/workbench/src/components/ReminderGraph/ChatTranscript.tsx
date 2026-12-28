import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type KeyboardEvent,
  type MouseEvent,
  type ReactNode,
} from 'react'
import {
  AlertCircle,
  ArrowDown,
  Check,
  CircleDot,
  Clock,
  Copy,
  CornerUpLeft,
  Eye,
  GitMerge,
  GitPullRequest,
  ListChecks,
  MessageSquare,
  MoreHorizontal,
  Pin,
  PinOff,
  SmilePlus,
  XCircle,
  CheckCircle2,
} from 'lucide-react'
import GithubIcon from '../ui/GithubIcon'
import { useI18n } from '../../i18n'
import { QUICK_REACTIONS } from '../../notifications/chatEmoji'
import {
  githubProfileUrl,
  resolveChatIdentity,
  type ChatIdentity,
} from '../../notifications/chatIdentity'
import { mentionsSelf } from '../../notifications/chatMentions'
import { hasGithubEntities } from '../../notifications/chatRichText'
import {
  buildTranscriptRows,
  latestMessageIdByTask,
  type TranscriptRow,
} from '../../notifications/chatTranscript'
import type {
  ChatGithubEventType,
  ChatMessage,
  ChatTaskCard,
  ChatThread,
} from '../../notifications/collaborationChatTypes'
import { SELF_PERSON_ID } from '../../notifications/collaborationDirectory'
import { nextTaskStatus } from '../../state/collaborationChatStore'
import BoardDigestProposalCard from './BoardDigestProposalCard'
import ChatAvatar from './ChatAvatar'
import ChatFloating from './ChatFloating'
import ChatRichText from './ChatRichText'
import styles from './ChatTranscript.module.css'

/** Layout effect in the browser; plain effect elsewhere (SSR/tests) to avoid warnings. */
const useIsoLayoutEffect = typeof window === 'undefined' ? useEffect : useLayoutEffect

const AVATAR_SIZE = 28
/** Distance from the bottom (px) within which the view keeps following new messages. */
const STICK_THRESHOLD = 56
const FLASH_MS = 1400

const GITHUB_EVENT_ICON: Record<ChatGithubEventType, typeof GitPullRequest> = {
  pr_opened: GitPullRequest,
  pr_merged: GitMerge,
  review_requested: Eye,
  ci_failed: XCircle,
  ci_passed: CheckCircle2,
  issue_opened: CircleDot,
}

interface Props {
  thread: ChatThread
  messages: ChatMessage[]
  tasks: ChatTaskCard[]
  unreadMarker?: { messageId: string; count: number }
  /** Agents currently composing a reply in this thread. */
  typingIds?: string[]
  /** Ask the view to scroll to (and flash) a message; bump `nonce` to repeat. */
  jumpTo?: { id: string; nonce: number }
  /** Search term highlighted inside message text. */
  highlight?: string
  activeMatchId?: string
  onAdvanceTask: (taskId: string) => void
  onReply: (message: ChatMessage) => void
  onToggleReaction: (messageId: string, emoji: string) => void
  onPin: (messageId: string | null) => void
  onMakeTask: (message: ChatMessage) => void
  onRetry: (messageId: string) => void
  onOpenGraph: () => void
}

interface FloatingState {
  kind: 'menu' | 'react'
  messageId: string
  x: number
  y: number
}

function hueStyle(hue: number): CSSProperties {
  return { '--author-hue': hue } as CSSProperties
}

function excerpt(message: ChatMessage): string {
  const text = message.cardTitle && message.kind !== 'text' ? message.cardTitle : message.body
  return text.split('\n').find((line) => line.trim())?.trim() ?? ''
}

export default function ChatTranscript({
  thread,
  messages,
  tasks,
  unreadMarker,
  typingIds = [],
  jumpTo,
  highlight,
  activeMatchId,
  onAdvanceTask,
  onReply,
  onToggleReaction,
  onPin,
  onMakeTask,
  onRetry,
  onOpenGraph,
}: Props) {
  const { ts, locale } = useI18n()
  const intlLocale = locale === 'zh' ? 'zh-CN' : 'en-US'

  const timeFormat = useMemo(
    () => new Intl.DateTimeFormat(intlLocale, { hour: 'numeric', minute: '2-digit' }),
    [intlLocale],
  )
  const dateFormat = useMemo(
    () => new Intl.DateTimeFormat(intlLocale, { month: 'short', day: 'numeric', weekday: 'short' }),
    [intlLocale],
  )

  const rows = useMemo(
    () =>
      buildTranscriptRows(messages, {
        selfId: SELF_PERSON_ID,
        unreadFromId: unreadMarker?.messageId,
      }),
    [messages, unreadMarker?.messageId],
  )
  const latestByTask = useMemo(() => latestMessageIdByTask(messages), [messages])
  const taskById = useMemo(() => new Map(tasks.map((task) => [task.id, task])), [tasks])
  const messageById = useMemo(() => new Map(messages.map((item) => [item.id, item])), [messages])

  const scrollRef = useRef<HTMLDivElement>(null)
  const stickRef = useRef(true)
  const lastThreadRef = useRef<string | null>(null)
  const lastCountRef = useRef(0)
  const lastTypingRef = useRef(0)
  const flashTimer = useRef<number | undefined>(undefined)
  const [newBelow, setNewBelow] = useState(0)
  const [flashId, setFlashId] = useState<string | null>(null)
  const [floating, setFloating] = useState<FloatingState | null>(null)
  const [focusedRow, setFocusedRow] = useState<string | null>(null)
  const [copiedId, setCopiedId] = useState<string | null>(null)
  // Ids already on screen: anything new after the first paint of a thread eases in.
  const knownRef = useRef<{ thread: string; ids: Set<string> }>({ thread: thread.id, ids: new Set() })
  const knownNow = knownRef.current.thread === thread.id ? knownRef.current.ids : null
  useEffect(() => {
    knownRef.current = { thread: thread.id, ids: new Set(messages.map((item) => item.id)) }
  }, [thread.id, messages])

  const closeFloating = useCallback(() => setFloating(null), [])

  const scrollToBottom = useCallback(() => {
    const el = scrollRef.current
    if (!el) return
    el.scrollTop = el.scrollHeight
    stickRef.current = true
    setNewBelow(0)
  }, [])

  const jumpToMessage = useCallback((id: string) => {
    const el = scrollRef.current
    const target = el?.querySelector<HTMLElement>(`[data-msg-id="${CSS.escape(id)}"]`)
    if (!el || !target) return
    el.scrollTop = Math.max(0, target.offsetTop - 72)
    stickRef.current = el.scrollHeight - el.scrollTop - el.clientHeight <= STICK_THRESHOLD
    setFlashId(id)
    window.clearTimeout(flashTimer.current)
    flashTimer.current = window.setTimeout(() => setFlashId(null), FLASH_MS)
  }, [])

  useEffect(() => () => window.clearTimeout(flashTimer.current), [])

  useEffect(() => {
    if (jumpTo) jumpToMessage(jumpTo.id)
    // `nonce` makes repeated jumps to the same message fire again.
  }, [jumpTo?.id, jumpTo?.nonce, jumpToMessage]) // eslint-disable-line react-hooks/exhaustive-deps

  const onScroll = useCallback(() => {
    const el = scrollRef.current
    if (!el) return
    const near = el.scrollHeight - el.scrollTop - el.clientHeight <= STICK_THRESHOLD
    stickRef.current = near
    if (near) setNewBelow(0)
  }, [])

  useIsoLayoutEffect(() => {
    const el = scrollRef.current
    if (!el) return
    if (lastThreadRef.current !== thread.id) {
      lastThreadRef.current = thread.id
      lastCountRef.current = messages.length
      lastTypingRef.current = typingIds.length
      const divider = el.querySelector<HTMLElement>('[data-unread-divider]')
      if (divider) {
        el.scrollTop = Math.max(0, divider.offsetTop - 48)
        stickRef.current = el.scrollHeight - el.scrollTop - el.clientHeight <= STICK_THRESHOLD
        setNewBelow(0)
      } else {
        scrollToBottom()
      }
      return
    }
    const typingGrew = typingIds.length > lastTypingRef.current
    lastTypingRef.current = typingIds.length
    const delta = messages.length - lastCountRef.current
    lastCountRef.current = messages.length
    if (delta <= 0) {
      if (typingGrew && stickRef.current) scrollToBottom()
      return
    }
    let fromSelf = false
    for (let i = rows.length - 1; i >= 0; i -= 1) {
      const row = rows[i]!
      if (row.type === 'message') {
        fromSelf = row.mine
        break
      }
    }
    if (stickRef.current || fromSelf) scrollToBottom()
    else setNewBelow((count) => count + delta)
  }, [thread.id, messages, rows, typingIds.length, scrollToBottom])

  const showNames = thread.kind !== 'dm'

  const openMenuAt = (message: ChatMessage, kind: FloatingState['kind'], x: number, y: number) =>
    setFloating({ kind, messageId: message.id, x, y })

  const openFromButton = (
    event: MouseEvent<HTMLButtonElement>,
    message: ChatMessage,
    kind: FloatingState['kind'],
  ) => {
    const rect = event.currentTarget.getBoundingClientRect()
    openMenuAt(message, kind, rect.left, rect.bottom + 4)
  }

  const copyText = (message: ChatMessage) => {
    void navigator.clipboard?.writeText(message.body).then(
      () => {
        setCopiedId(message.id)
        window.setTimeout(() => setCopiedId((id) => (id === message.id ? null : id)), 1200)
      },
      () => undefined,
    )
  }

  const renderTime = (message: ChatMessage) => (
    <time className={styles.time} dateTime={new Date(message.createdAt).toISOString()}>
      {timeFormat.format(new Date(message.createdAt))}
    </time>
  )

  const renderStatus = (message: ChatMessage) => {
    if (message.authorId !== SELF_PERSON_ID || !message.status) return null
    const label = ts(
      message.status === 'sending'
        ? 'notificationCenter.chat.sendSending'
        : message.status === 'failed'
          ? 'notificationCenter.chat.sendFailed'
          : 'notificationCenter.chat.sendSent',
    )
    const Icon = message.status === 'sending' ? Clock : message.status === 'failed' ? AlertCircle : Check
    return (
      <span
        className={`${styles.sendStatus} ${message.status === 'failed' ? styles.sendFailed : ''}`}
        role="img"
        aria-label={label}
        title={label}
      >
        <Icon size={12} strokeWidth={1.75} aria-hidden />
      </span>
    )
  }

  const renderMeta = (message: ChatMessage) => (
    <span className={styles.meta}>
      {renderTime(message)}
      {renderStatus(message)}
    </span>
  )

  const renderTaskAction = (message: ChatMessage) => {
    if (!message.taskId || latestByTask.get(message.taskId) !== message.id) return null
    const task = taskById.get(message.taskId)
    if (!task || task.status === 'done' || task.status === 'cancelled') return null
    const next = nextTaskStatus(task.status)
    return (
      <button type="button" className={styles.taskAction} onClick={() => onAdvanceTask(task.id)}>
        {ts('notificationCenter.chat.taskAdvanceTo', {
          status: ts(`notificationCenter.chat.taskStatus.${next}`),
        })}
      </button>
    )
  }

  const renderNameLine = (identity: ChatIdentity) => (
    <div className={styles.nameLine}>
      <span className={styles.authorName} style={hueStyle(identity.hue)}>
        {identity.displayName}
      </span>
      {identity.githubLogin ? (
        <a
          className={styles.login}
          href={githubProfileUrl(identity.githubLogin)}
          target="_blank"
          rel="noopener noreferrer"
          title={ts('notificationCenter.chat.openOnGithub', { login: identity.githubLogin })}
        >
          @{identity.githubLogin}
        </a>
      ) : null}
      {identity.kind === 'agent' ? (
        <span className={`${styles.badge} ${styles.badgeAgent}`}>
          {ts('notificationCenter.chat.agentBadge')}
          {identity.agentRoleLabel ? ` · ${identity.agentRoleLabel}` : ''}
        </span>
      ) : identity.kind === 'bot' ? (
        <span className={`${styles.badge} ${styles.badgeAgent}`}>
          {ts('notificationCenter.chat.botBadge')}
        </span>
      ) : identity.roleTag ? (
        <span className={styles.badge}>{ts(`notificationCenter.chat.role.${identity.roleTag}`)}</span>
      ) : null}
    </div>
  )

  const renderQuote = (message: ChatMessage) => {
    if (!message.replyToId) return null
    const original = messageById.get(message.replyToId)
    if (!original) {
      return <p className={`${styles.quote} ${styles.quoteGone}`}>{ts('notificationCenter.chat.replyUnavailable')}</p>
    }
    const author = resolveChatIdentity(original.authorId)
    return (
      <button
        type="button"
        className={styles.quote}
        style={hueStyle(author.hue)}
        onClick={() => jumpToMessage(original.id)}
        aria-label={ts('notificationCenter.chat.jumpToOriginal', { name: author.displayName })}
      >
        <span className={styles.quoteAuthor}>{author.displayName}</span>
        <span className={styles.quoteText}>{excerpt(original)}</span>
      </button>
    )
  }

  const renderReactions = (message: ChatMessage, mine: boolean) => {
    const entries = Object.entries(message.reactions ?? {})
    if (entries.length === 0) return null
    return (
      <div
        className={`${styles.reactions} ${mine ? styles.reactionsMine : ''}`}
        role="group"
        aria-label={ts('notificationCenter.chat.reactionsLabel')}
      >
        {entries.map(([emoji, reactors]) => {
          const reacted = reactors.includes(SELF_PERSON_ID)
          const names = reactors.map((id) => resolveChatIdentity(id).displayName).join(', ')
          return (
            <button
              key={emoji}
              type="button"
              className={`${styles.reaction} ${reacted ? styles.reactionOn : ''}`}
              aria-pressed={reacted}
              title={names}
              onClick={() => onToggleReaction(message.id, emoji)}
            >
              <span aria-hidden>{emoji}</span>
              <span className={styles.reactionCount}>{reactors.length}</span>
              <span className={styles.srOnly}>{names}</span>
            </button>
          )
        })}
      </div>
    )
  }

  const renderToolbar = (message: ChatMessage) => {
    const tab = focusedRow === message.id ? 0 : -1
    return (
      <div className={styles.toolbar} role="toolbar" aria-label={ts('notificationCenter.chat.messageActions')}>
        <button
          type="button"
          className={styles.toolBtn}
          tabIndex={tab}
          aria-label={ts('notificationCenter.chat.reply')}
          title={ts('notificationCenter.chat.reply')}
          onClick={() => onReply(message)}
        >
          <CornerUpLeft size={14} strokeWidth={1.75} aria-hidden />
        </button>
        <button
          type="button"
          className={styles.toolBtn}
          tabIndex={tab}
          aria-label={ts('notificationCenter.chat.addReaction')}
          title={ts('notificationCenter.chat.addReaction')}
          aria-haspopup="true"
          onClick={(event) => openFromButton(event, message, 'react')}
        >
          <SmilePlus size={14} strokeWidth={1.75} aria-hidden />
        </button>
        <button
          type="button"
          className={styles.toolBtn}
          tabIndex={tab}
          aria-label={ts('notificationCenter.chat.moreActions')}
          title={ts('notificationCenter.chat.moreActions')}
          aria-haspopup="menu"
          onClick={(event) => openFromButton(event, message, 'menu')}
        >
          <MoreHorizontal size={14} strokeWidth={1.75} aria-hidden />
        </button>
      </div>
    )
  }

  const renderGithubCard = (message: ChatMessage) => {
    const event = message.githubEvent!
    const Icon = GITHUB_EVENT_ICON[event.type]
    const href =
      event.url ??
      (event.number
        ? `https://github.com/${event.repo}/${event.type === 'issue_opened' ? 'issues' : 'pull'}/${event.number}`
        : `https://github.com/${event.repo}`)
    const tone =
      event.type === 'ci_failed'
        ? styles.toneError
        : event.type === 'ci_passed' || event.type === 'pr_merged'
          ? styles.toneOk
          : ''
    return (
      <article
        className={`${styles.card} ${styles.githubCard} ${
          event.type === 'ci_failed'
            ? styles.stripeError
            : event.type === 'ci_passed'
              ? styles.stripeOk
              : event.type === 'pr_merged'
                ? styles.stripeMerged
                : ''
        }`}
      >
        <span className={styles.srOnly}>GitHub</span>
        <header className={styles.cardHead}>
          <Icon size={12} strokeWidth={1.75} aria-hidden />
          <span className={styles.cardKind}>{event.repo}</span>
          <span className={`${styles.statusPill} ${tone}`}>
            {ts(`notificationCenter.chat.githubEvent.${event.type}`)}
          </span>
        </header>
        <a className={styles.githubTitle} href={href} target="_blank" rel="noopener noreferrer">
          {event.number ? <span className={styles.githubNum}>#{event.number}</span> : null}
          {event.title}
        </a>
        <p className={styles.cardBody}>
          {event.actor ? ts('notificationCenter.chat.githubBy', { actor: event.actor }) : ''}
          {renderTime(message)}
        </p>
      </article>
    )
  }

  const renderRow = (row: TranscriptRow) => {
    if (row.type === 'day') {
      const label =
        row.label === 'today'
          ? ts('notificationCenter.chat.dayToday')
          : row.label === 'yesterday'
            ? ts('notificationCenter.chat.dayYesterday')
            : dateFormat.format(new Date(row.at))
      return (
        <div key={row.key} className={styles.divider} role="separator">
          <span className={styles.dayPill}>{label}</span>
        </div>
      )
    }
    if (row.type === 'unread') {
      return (
        <div
          key={row.key}
          className={`${styles.divider} ${styles.unreadDivider}`}
          role="separator"
          data-unread-divider
        >
          <span className={styles.unreadPill}>
            {ts('notificationCenter.chat.unreadDivider', { count: row.count })}
          </span>
        </div>
      )
    }

    const { message, mine, variant, groupPos } = row

    if (variant === 'proposal') {
      return (
        <div key={row.key} className={styles.proposalWrap} data-msg-id={message.id}>
          <BoardDigestProposalCard proposalId={message.proposalId!} />
        </div>
      )
    }

    if (variant === 'system') {
      return (
        <div key={row.key} className={styles.systemRow} data-msg-id={message.id}>
          <article className={styles.systemCard}>
            {message.cardTitle ? <p className={styles.systemTitle}>{message.cardTitle}</p> : null}
            <p className={styles.systemBody}>{message.body}</p>
            <div className={styles.systemFoot}>{renderTime(message)}</div>
          </article>
        </div>
      )
    }

    const identity = resolveChatIdentity(message.authorId)
    const startsGroup = groupPos === 'single' || groupPos === 'first'
    const endsGroup = groupPos === 'single' || groupPos === 'last'
    const task = message.taskId ? taskById.get(message.taskId) : undefined
    const mentioned = !mine && variant === 'bubble' && mentionsSelf(message.body)
    const posClass = `${startsGroup ? styles.startsGroup : ''} ${endsGroup ? styles.endsGroup : ''}`
    const failed = mine && message.status === 'failed'

    return (
      <div
        key={row.key}
        data-msg-id={message.id}
        tabIndex={0}
        className={`${styles.msgRow} ${mine ? styles.mine : ''} ${startsGroup ? styles.rowStart : ''} ${
          flashId === message.id ? styles.flash : ''
        } ${activeMatchId === message.id ? styles.matchActive : ''} ${
          knownNow && !knownNow.has(message.id) ? styles.enter : ''
        }`}
        onFocus={() => setFocusedRow(message.id)}
        onBlur={(event) => {
          if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setFocusedRow(null)
        }}
        onContextMenu={(event) => {
          event.preventDefault()
          openMenuAt(message, 'menu', event.clientX, event.clientY)
        }}
        onKeyDown={(event: KeyboardEvent<HTMLDivElement>) => {
          if (event.target !== event.currentTarget) return
          if (event.key === 'ContextMenu' || (event.shiftKey && event.key === 'F10')) {
            event.preventDefault()
            const rect = event.currentTarget.getBoundingClientRect()
            openMenuAt(message, 'menu', rect.left + 24, rect.top + 24)
          } else if (event.key === 'r' || event.key === 'R') {
            event.preventDefault()
            onReply(message)
          }
        }}
      >
        {!mine ? (
          <div className={styles.avatarCol}>
            {endsGroup ? <ChatAvatar participant={identity} size={AVATAR_SIZE} /> : null}
          </div>
        ) : null}
        <div className={styles.msgCol}>
          {!mine && showNames && startsGroup && variant !== 'github' ? renderNameLine(identity) : null}
          <div className={styles.bubbleWrap}>
            {variant === 'github' ? (
              renderGithubCard(message)
            ) : variant === 'task' || variant === 'event' ? (
              <article
                className={`${styles.card} ${mine ? styles.cardMine : ''} ${
                  variant === 'event' ? styles.cardEvent : ''
                } ${task?.status === 'running' ? styles.stripeRunning : ''} ${
                  task?.status === 'done' ? styles.stripeOk : ''
                }`}
              >
                <span className={styles.srOnly}>{identity.displayName}</span>
                {renderQuote(message)}
                <header className={styles.cardHead}>
                  <ListChecks size={12} strokeWidth={1.75} aria-hidden />
                  <span className={styles.cardKind}>{ts('notificationCenter.chat.taskCardLabel')}</span>
                  {task ? (
                    <span className={`${styles.statusPill} ${styles[`status_${task.status}`] ?? ''}`}>
                      {ts(`notificationCenter.chat.taskStatus.${task.status}`)}
                    </span>
                  ) : null}
                </header>
                {message.cardTitle ? <p className={styles.cardTitle}>{message.cardTitle}</p> : null}
                <p className={styles.cardBody}>
                  {message.body}
                  {renderTime(message)}
                </p>
                {variant === 'task' && task ? (
                  <p className={styles.cardAssignee}>
                    <ChatAvatar participant={task.assigneeId} size={16} />
                    {ts('notificationCenter.chat.taskAssignedTo', {
                      name: resolveChatIdentity(task.assigneeId).displayName,
                    })}
                  </p>
                ) : null}
                {renderTaskAction(message)}
              </article>
            ) : (
              <article
                title={timeFormat.format(new Date(message.createdAt))}
                className={`${styles.bubble} ${mine ? styles.bubbleMine : ''} ${posClass} ${
                  mentioned ? styles.bubbleMention : ''
                } ${failed ? styles.bubbleFailed : ''}`}
              >
                <span className={styles.srOnly}>
                  {identity.displayName}
                  {mentioned ? ` — ${ts('notificationCenter.chat.mentionsYou')}` : ''}
                </span>
                {renderQuote(message)}
                {message.cardTitle ? <p className={styles.chip}>{message.cardTitle}</p> : null}
                <div className={styles.bubbleInner}>
                  <div className={styles.bubbleText}>
                    <ChatRichText body={message.body} repoKey={thread.repoKey} highlight={highlight} />
                  </div>
                  {endsGroup || (mine && message.status && message.status !== 'sent')
                    ? renderMeta(message)
                    : null}
                </div>
                {renderTaskAction(message)}
                {failed ? (
                  <button type="button" className={styles.retry} onClick={() => onRetry(message.id)}>
                    {ts('notificationCenter.chat.sendFailed')} · {ts('notificationCenter.chat.retry')}
                  </button>
                ) : null}
              </article>
            )}
            {thread.pinnedMessageId === message.id ? (
              <span className={styles.pinnedMark} title={ts('notificationCenter.chat.pinnedLabel')}>
                <Pin size={12} strokeWidth={1.75} aria-hidden />
              </span>
            ) : null}
            {renderToolbar(message)}
          </div>
          {renderReactions(message, mine)}
        </div>
      </div>
    )
  }

  const floatingMessage = floating ? messageById.get(floating.messageId) : undefined
  const typingNames = typingIds.map((id) => resolveChatIdentity(id).displayName).join(', ')

  return (
    <div className={styles.wrap}>
      <div
        ref={scrollRef}
        className={styles.transcript}
        role="log"
        aria-live="polite"
        aria-relevant="additions"
        aria-label={ts('notificationCenter.chat.transcriptLabel')}
        onScroll={onScroll}
      >
        {rows.length === 0 ? (
          <div className={styles.empty}>
            <MessageSquare size={20} strokeWidth={1.75} aria-hidden />
            <p className={styles.emptyTitle}>{ts('notificationCenter.chat.emptyThreadTitle')}</p>
            <p className={styles.emptyHint}>{ts('notificationCenter.chat.emptyThreadHint')}</p>
          </div>
        ) : (
          rows.map(renderRow)
        )}
        {typingIds.length > 0 ? (
          <div className={`${styles.msgRow} ${styles.rowStart} ${styles.typingRow}`}>
            <div className={styles.avatarCol}>
              <ChatAvatar participant={typingIds[0]!} size={AVATAR_SIZE} />
            </div>
            <div className={styles.typingBubble} role="status">
              <span className={styles.dots} aria-hidden>
                <i />
                <i />
                <i />
              </span>
              <span className={styles.srOnly}>
                {ts('notificationCenter.chat.typingLabel', { name: typingNames })}
              </span>
            </div>
            <span className={styles.typingLabel} aria-hidden>
              {ts('notificationCenter.chat.typingLabel', { name: typingNames })}
            </span>
          </div>
        ) : null}
      </div>
      {newBelow > 0 ? (
        <button
          type="button"
          className={styles.jump}
          aria-label={ts('notificationCenter.chat.jumpToLatestAria')}
          onClick={scrollToBottom}
        >
          <ArrowDown size={16} strokeWidth={1.75} aria-hidden />
          <span className={styles.jumpCount} aria-hidden>
            {newBelow > 99 ? '99+' : newBelow}
          </span>
        </button>
      ) : null}

      {floating && floatingMessage && floating.kind === 'react' ? (
        <ChatFloating
          x={floating.x}
          y={floating.y}
          label={ts('notificationCenter.chat.addReaction')}
          role="group"
          onClose={closeFloating}
        >
          <div className={styles.emojiRow}>
            {QUICK_REACTIONS.map((emoji) => (
              <button
                key={emoji}
                type="button"
                className={styles.emojiBtn}
                aria-label={emoji}
                onClick={() => {
                  onToggleReaction(floatingMessage.id, emoji)
                  closeFloating()
                }}
              >
                {emoji}
              </button>
            ))}
          </div>
        </ChatFloating>
      ) : null}

      {floating && floatingMessage && floating.kind === 'menu' ? (
        <ChatFloating
          x={floating.x}
          y={floating.y}
          label={ts('notificationCenter.chat.messageActions')}
          onClose={closeFloating}
        >
          <div className={styles.menuEmojis} role="group" aria-label={ts('notificationCenter.chat.addReaction')}>
            {QUICK_REACTIONS.map((emoji) => (
              <button
                key={emoji}
                type="button"
                className={styles.emojiBtn}
                aria-label={emoji}
                onClick={() => {
                  onToggleReaction(floatingMessage.id, emoji)
                  closeFloating()
                }}
              >
                {emoji}
              </button>
            ))}
          </div>
          <div className={styles.menuDivider} role="separator" />
          <MenuItem
            icon={<CornerUpLeft size={14} strokeWidth={1.75} aria-hidden />}
            hint="R"
            label={ts('notificationCenter.chat.reply')}
            onSelect={() => {
              onReply(floatingMessage)
              closeFloating()
            }}
          />
          <MenuItem
            icon={
              copiedId === floatingMessage.id ? (
                <Check size={14} strokeWidth={1.75} aria-hidden />
              ) : (
                <Copy size={14} strokeWidth={1.75} aria-hidden />
              )
            }
            label={ts('notificationCenter.chat.copy')}
            onSelect={() => {
              copyText(floatingMessage)
              closeFloating()
            }}
          />
          <div className={styles.menuDivider} role="separator" />
          <MenuItem
            icon={
              thread.pinnedMessageId === floatingMessage.id ? (
                <PinOff size={14} strokeWidth={1.75} aria-hidden />
              ) : (
                <Pin size={14} strokeWidth={1.75} aria-hidden />
              )
            }
            label={
              thread.pinnedMessageId === floatingMessage.id
                ? ts('notificationCenter.chat.unpin')
                : ts('notificationCenter.chat.pin')
            }
            onSelect={() => {
              onPin(thread.pinnedMessageId === floatingMessage.id ? null : floatingMessage.id)
              closeFloating()
            }}
          />
          <MenuItem
            icon={<ListChecks size={14} strokeWidth={1.75} aria-hidden />}
            label={ts('notificationCenter.chat.makeTask')}
            onSelect={() => {
              onMakeTask(floatingMessage)
              closeFloating()
            }}
          />
          {hasGithubEntities(floatingMessage.body) ? (
            <MenuItem
              icon={<GithubIcon size={14} aria-hidden />}
              label={ts('notificationCenter.chat.openGraph')}
              onSelect={() => {
                onOpenGraph()
                closeFloating()
              }}
            />
          ) : null}
        </ChatFloating>
      ) : null}
    </div>
  )
}

function MenuItem({
  icon,
  label,
  hint,
  onSelect,
}: {
  icon: ReactNode
  label: string
  hint?: string
  onSelect: () => void
}) {
  return (
    <button type="button" role="menuitem" className={styles.menuItem} onClick={onSelect}>
      {icon}
      <span className={styles.menuLabel}>{label}</span>
      {hint ? <kbd className={styles.menuHint}>{hint}</kbd> : null}
    </button>
  )
}
