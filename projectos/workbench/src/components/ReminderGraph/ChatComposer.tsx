import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type KeyboardEvent,
} from 'react'
import { AtSign, ListChecks, Send, Smile, X } from 'lucide-react'
import { useI18n } from '../../i18n'
import { COMPOSER_EMOJI } from '../../notifications/chatEmoji'
import { resolveChatIdentity } from '../../notifications/chatIdentity'
import {
  applyMention,
  filterMentionCandidates,
  findMentionQuery,
  mentionCandidates,
  type MentionCandidate,
} from '../../notifications/chatMentions'
import type { ChatMessage } from '../../notifications/collaborationChatTypes'
import ChatAvatar from './ChatAvatar'
import ChatFloating from './ChatFloating'
import styles from './ChatComposer.module.css'

const COMPOSER_MAX_HEIGHT = 140

interface Props {
  threadId: string
  memberIds: string[]
  value: string
  onChange: (value: string) => void
  replyTo: ChatMessage | null
  onCancelReply: () => void
  /** Bump to move focus into the composer (e.g. after choosing "Reply"). */
  focusNonce: number
  onSend: () => void
  onAssignTask: () => void
}

function excerpt(message: ChatMessage): string {
  const text = message.cardTitle && message.kind !== 'text' ? message.cardTitle : message.body
  return text.split('\n').find((line) => line.trim())?.trim() ?? ''
}

export default function ChatComposer({
  threadId,
  memberIds,
  value,
  onChange,
  replyTo,
  onCancelReply,
  focusNonce,
  onSend,
  onAssignTask,
}: Props) {
  const { ts } = useI18n()
  const ref = useRef<HTMLTextAreaElement>(null)
  const emojiBtnRef = useRef<HTMLButtonElement>(null)
  const [caret, setCaret] = useState(0)
  const [active, setActive] = useState(0)
  const [dismissedAt, setDismissedAt] = useState<number | null>(null)
  const [emojiAt, setEmojiAt] = useState<{ x: number; y: number } | null>(null)

  const candidates = useMemo(() => mentionCandidates(memberIds), [memberIds])
  const mention = findMentionQuery(value, caret)
  const options: MentionCandidate[] =
    mention && dismissedAt !== mention.start ? filterMentionCandidates(candidates, mention.query) : []
  const mentionOpen = options.length > 0

  const slashOpen = /^\/[a-z]*$/.test(value) && 'task'.startsWith(value.slice(1)) && !mentionOpen

  useEffect(() => setActive(0), [mention?.query, mention?.start])

  useEffect(() => {
    if (!mentionOpen) return
    const id = options[active]?.id
    if (id) document.getElementById(`chat-mention-${id}`)?.scrollIntoView({ block: 'nearest' })
  }, [active, mentionOpen]) // eslint-disable-line react-hooks/exhaustive-deps

  // Auto-grow up to a cap; the scrollbar takes over beyond it.
  useLayoutEffect(() => {
    const el = ref.current
    if (!el) return
    el.style.height = 'auto'
    el.style.height = `${Math.min(el.scrollHeight, COMPOSER_MAX_HEIGHT)}px`
  }, [value, threadId])

  useEffect(() => {
    if (focusNonce > 0) ref.current?.focus()
  }, [focusNonce])

  const placeCaret = useCallback((position: number) => {
    requestAnimationFrame(() => {
      const el = ref.current
      if (!el) return
      el.focus()
      el.setSelectionRange(position, position)
      setCaret(position)
    })
  }, [])

  const choose = (candidate: MentionCandidate) => {
    if (!mention) return
    const applied = applyMention(value, mention, caret, candidate.handle)
    onChange(applied.text)
    placeCaret(applied.caret)
  }

  const insertAtCaret = (text: string) => {
    const el = ref.current
    const start = el?.selectionStart ?? value.length
    const end = el?.selectionEnd ?? value.length
    const needsSpace = text === '@' && start > 0 && !/\s/.test(value[start - 1] ?? '')
    const insert = needsSpace ? ` ${text}` : text
    onChange(`${value.slice(0, start)}${insert}${value.slice(end)}`)
    placeCaret(start + insert.length)
  }

  const onKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (event.nativeEvent.isComposing) return // never hijack IME composition
    if (mentionOpen) {
      if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
        event.preventDefault()
        const step = event.key === 'ArrowDown' ? 1 : -1
        setActive((index) => (index + step + options.length) % options.length)
        return
      }
      if (event.key === 'Enter' || event.key === 'Tab') {
        event.preventDefault()
        choose(options[active] ?? options[0]!)
        return
      }
      if (event.key === 'Escape') {
        event.preventDefault()
        setDismissedAt(mention!.start)
        return
      }
    }
    if (slashOpen && (event.key === 'Tab' || (event.key === 'Enter' && value !== '/task'))) {
      event.preventDefault()
      onChange('/task ')
      placeCaret(6)
      return
    }
    if (event.key === 'Enter' && !event.shiftKey) {
      event.preventDefault()
      onSend()
    }
  }

  const syncCaret = () => setCaret(ref.current?.selectionStart ?? 0)

  return (
    <form
      className={styles.composer}
      onSubmit={(event) => {
        event.preventDefault()
        onSend()
      }}
    >

      {mentionOpen ? (
        <ul
          className={styles.picker}
          role="listbox"
          id="chat-mention-list"
          aria-label={ts('notificationCenter.chat.mentionListLabel')}
        >
          {options.map((candidate, index) => (
            <li key={candidate.id} role="presentation">
              <button
                type="button"
                role="option"
                id={`chat-mention-${candidate.id}`}
                aria-selected={index === active}
                className={`${styles.option} ${index === active ? styles.optionOn : ''}`}
                // keep focus in the textarea so the caret survives the click
                onMouseDown={(event) => event.preventDefault()}
                onClick={() => choose(candidate)}
              >
                <ChatAvatar participant={candidate.id} size={20} />
                <span className={styles.optionName}>{candidate.displayName}</span>
                <span className={styles.optionHandle}>@{candidate.handle}</span>
                {candidate.kind === 'agent' ? (
                  <span className={styles.optionTag}>{ts('notificationCenter.chat.agentBadge')}</span>
                ) : null}
              </button>
            </li>
          ))}
        </ul>
      ) : null}

      {slashOpen ? (
        <ul className={styles.picker} role="listbox" aria-label={ts('notificationCenter.chat.slashLabel')}>
          <li role="presentation">
            <button
              type="button"
              role="option"
              aria-selected
              className={`${styles.option} ${styles.optionOn}`}
              onMouseDown={(event) => event.preventDefault()}
              onClick={() => {
                onChange('/task ')
                placeCaret(6)
              }}
            >
              <ListChecks size={14} strokeWidth={1.75} aria-hidden />
              <span className={styles.optionName}>/task</span>
              <span className={styles.optionHandle}>{ts('notificationCenter.chat.slashTaskHint')}</span>
            </button>
          </li>
        </ul>
      ) : null}

      <div className={styles.box}>
        {replyTo ? (
          <div
            className={styles.replyBar}
            style={{ '--author-hue': resolveChatIdentity(replyTo.authorId).hue } as CSSProperties}
          >
            <div className={styles.replyText}>
              <span className={styles.replyLabel}>
                {ts('notificationCenter.chat.replyingTo', {
                  name: resolveChatIdentity(replyTo.authorId).displayName,
                })}
              </span>
              <span className={styles.replyExcerpt}>{excerpt(replyTo)}</span>
            </div>
            <button
              type="button"
              className={styles.iconBtn}
              aria-label={ts('notificationCenter.chat.cancelReply')}
              onClick={onCancelReply}
            >
              <X size={13} strokeWidth={1.75} aria-hidden />
            </button>
          </div>
        ) : null}
        <div className={styles.row}>
          <div className={styles.tools}>
            <button
              type="button"
              className={styles.iconBtn}
              aria-label={ts('notificationCenter.chat.toolbarMention')}
              title={ts('notificationCenter.chat.toolbarMention')}
              onClick={() => insertAtCaret('@')}
            >
              <AtSign size={15} strokeWidth={1.75} aria-hidden />
            </button>
            <button
              ref={emojiBtnRef}
              type="button"
              className={styles.iconBtn}
              aria-label={ts('notificationCenter.chat.toolbarEmoji')}
              title={ts('notificationCenter.chat.toolbarEmoji')}
              aria-haspopup="true"
              aria-expanded={Boolean(emojiAt)}
              onClick={() => {
                const rect = emojiBtnRef.current?.getBoundingClientRect()
                if (!rect) return
                // Open upward: the composer sits at the bottom of the panel.
                setEmojiAt({ x: rect.left, y: rect.top - 4 })
              }}
            >
              <Smile size={14} strokeWidth={1.75} aria-hidden />
            </button>
            <button
              type="button"
              className={styles.iconBtn}
              aria-label={ts('notificationCenter.chat.assignTask')}
              title={ts('notificationCenter.chat.assignTask')}
              onClick={onAssignTask}
            >
              <ListChecks size={15} strokeWidth={1.75} aria-hidden />
            </button>
          </div>
          <textarea
            ref={ref}
            className={styles.input}
            rows={1}
            value={value}
            role="combobox"
            aria-expanded={mentionOpen}
            aria-controls={mentionOpen ? 'chat-mention-list' : undefined}
            aria-activedescendant={mentionOpen && options[active] ? `chat-mention-${options[active]!.id}` : undefined}
            aria-autocomplete="list"
            aria-label={ts('notificationCenter.chat.composerLabel')}
            title={ts('notificationCenter.chat.composerHint')}
            placeholder={ts('notificationCenter.chat.composerPlaceholder')}
            onChange={(event) => {
              onChange(event.target.value)
              setCaret(event.target.selectionStart)
              setDismissedAt(null)
            }}
            onKeyDown={onKeyDown}
            onKeyUp={syncCaret}
            onClick={syncCaret}
            onSelect={syncCaret}
          />
          <button
            type="submit"
            className={`${styles.sendBtn} ${value.trim() ? styles.sendReady : ''}`}
            aria-label={ts('notificationCenter.chat.send')}
            title={ts('notificationCenter.chat.composerHint')}
            disabled={!value.trim()}
          >
            <Send size={15} strokeWidth={1.75} aria-hidden />
          </button>
        </div>
      </div>

      {emojiAt ? (
        <ChatFloating
          x={emojiAt.x}
          y={emojiAt.y}
          role="group"
          above
          label={ts('notificationCenter.chat.toolbarEmoji')}
          onClose={() => setEmojiAt(null)}
        >
          <div className={styles.emojiGrid}>
            {COMPOSER_EMOJI.map((emoji) => (
              <button
                key={emoji}
                type="button"
                className={styles.emojiBtn}
                aria-label={emoji}
                onClick={() => {
                  insertAtCaret(emoji)
                  setEmojiAt(null)
                }}
              >
                {emoji}
              </button>
            ))}
          </div>
        </ChatFloating>
      ) : null}
    </form>
  )
}
