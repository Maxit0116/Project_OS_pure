import { useMemo, useState } from 'react'
import { Hash, Send, UserRound } from 'lucide-react'
import { useI18n } from '../../i18n'
import {
  buildChatDirectory,
  personById,
  channelById,
  SELF_PERSON_ID,
} from '../../notifications/collaborationDirectory'
import type { DirectoryLens } from '../../notifications/collaborationChatTypes'
import { useCollaborationChatStore } from '../../state/collaborationChatStore'
import styles from './CollaborationChatPanel.module.css'

const LENSES: DirectoryLens[] = ['repo', 'org', 'role', 'direct']

function formatTime(at: number): string {
  try {
    return new Intl.DateTimeFormat(undefined, {
      hour: 'numeric',
      minute: '2-digit',
    }).format(new Date(at))
  } catch {
    return ''
  }
}

export default function CollaborationChatPanel() {
  const { ts } = useI18n()
  const lens = useCollaborationChatStore((s) => s.lens)
  const threads = useCollaborationChatStore((s) => s.threads)
  const messages = useCollaborationChatStore((s) => s.messages)
  const activeThreadId = useCollaborationChatStore((s) => s.activeThreadId)
  const setLens = useCollaborationChatStore((s) => s.setLens)
  const openThread = useCollaborationChatStore((s) => s.openThread)
  const sendMessage = useCollaborationChatStore((s) => s.sendMessage)
  const [draft, setDraft] = useState('')

  const nodes = useMemo(() => buildChatDirectory(lens, threads), [lens, threads])
  const activeThread = threads.find((thread) => thread.id === activeThreadId) ?? null
  const transcript = useMemo(
    () =>
      messages
        .filter((message) => message.threadId === activeThreadId)
        .sort((a, b) => a.createdAt - b.createdAt),
    [messages, activeThreadId],
  )

  const contextPerson = activeThread?.personId ? personById(activeThread.personId) : undefined
  const contextChannel = activeThread?.channelId ? channelById(activeThread.channelId) : undefined

  const onSend = () => {
    if (!activeThreadId) return
    sendMessage(activeThreadId, draft)
    setDraft('')
  }

  return (
    <div className={styles.mailbox}>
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
        <ul className={styles.sidebarList}>
          {nodes.map((node) => {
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
            return (
              <li key={node.id}>
                <button
                  type="button"
                  className={`${styles.sidebarItem} ${selected ? styles.sidebarItemSelected : ''}`}
                  style={{ paddingLeft: 8 + node.depth * 12 }}
                  onClick={() => openThread(node.threadId!)}
                >
                  {node.kind === 'channel' ? (
                    <Hash size={12} strokeWidth={1.75} aria-hidden />
                  ) : (
                    <UserRound size={12} strokeWidth={1.75} aria-hidden />
                  )}
                  <span className={styles.sidebarLabel}>
                    {node.labelKey
                      ? ts(`notificationCenter.chat.${node.labelKey}`)
                      : node.label}
                  </span>
                  {node.unread ? <span className={styles.badge}>{node.unread}</span> : null}
                </button>
              </li>
            )
          })}
        </ul>
      </nav>

      <section className={styles.thread} aria-label={ts('notificationCenter.chat.threadLabel')}>
        {activeThread ? (
          <>
            <header className={styles.threadHeader}>
              <h3 className={styles.threadTitle}>{activeThread.title}</h3>
              {activeThread.repoKey ? (
                <span className={styles.threadMeta}>{activeThread.repoKey}</span>
              ) : null}
            </header>
            <div className={styles.transcript}>
              {transcript.length === 0 ? (
                <p className={styles.empty}>{ts('notificationCenter.chat.emptyThread')}</p>
              ) : (
                transcript.map((message) => {
                  const mine = message.authorId === SELF_PERSON_ID
                  const author =
                    message.authorId === 'system'
                      ? ts('notificationCenter.chat.systemAuthor')
                      : (personById(message.authorId)?.displayName ?? message.authorId)
                  return (
                    <article
                      key={message.id}
                      className={`${styles.bubble} ${mine ? styles.bubbleMine : ''}`}
                    >
                      <header className={styles.bubbleMeta}>
                        <span>{author}</span>
                        <span>{formatTime(message.createdAt)}</span>
                      </header>
                      {message.cardTitle ? (
                        <p className={styles.card}>{message.cardTitle}</p>
                      ) : null}
                      <p className={styles.bubbleBody}>{message.body}</p>
                    </article>
                  )
                })
              )}
            </div>
            <form
              className={styles.composer}
              onSubmit={(event) => {
                event.preventDefault()
                onSend()
              }}
            >
              <input
                className={styles.composerInput}
                value={draft}
                placeholder={ts('notificationCenter.chat.composerPlaceholder')}
                onChange={(event) => setDraft(event.target.value)}
              />
              <button
                type="submit"
                className={styles.sendBtn}
                aria-label={ts('notificationCenter.chat.send')}
                disabled={!draft.trim()}
              >
                <Send size={14} strokeWidth={1.75} aria-hidden />
              </button>
            </form>
          </>
        ) : (
          <p className={styles.empty}>{ts('notificationCenter.chat.pickThread')}</p>
        )}
      </section>

      <aside className={styles.context} aria-label={ts('notificationCenter.chat.contextLabel')}>
        {contextPerson ? (
          <>
            <h3 className={styles.contextTitle}>{contextPerson.displayName}</h3>
            <p className={styles.contextLine}>
              {contextPerson.roleTags
                .map((role) => ts(`notificationCenter.chat.role.${role}`))
                .join(' · ')}
            </p>
            {contextPerson.githubLogin ? (
              <p className={styles.contextLine}>@{contextPerson.githubLogin}</p>
            ) : null}
            {contextPerson.managerId ? (
              <p className={styles.contextLine}>
                {ts('notificationCenter.chat.reportsTo', {
                  name: personById(contextPerson.managerId)?.displayName ?? contextPerson.managerId,
                })}
              </p>
            ) : null}
          </>
        ) : contextChannel ? (
          <>
            <h3 className={styles.contextTitle}>#{contextChannel.title}</h3>
            {contextChannel.repoKey ? (
              <p className={styles.contextLine}>{contextChannel.repoKey}</p>
            ) : null}
            <ul className={styles.memberList}>
              {contextChannel.memberIds.map((id) => (
                <li key={id}>{personById(id)?.displayName ?? id}</li>
              ))}
            </ul>
          </>
        ) : activeThread?.kind === 'work' ? (
          <>
            <h3 className={styles.contextTitle}>{ts('notificationCenter.chat.workContext')}</h3>
            <p className={styles.contextLine}>{activeThread.title}</p>
          </>
        ) : (
          <p className={styles.contextLine}>{ts('notificationCenter.chat.contextEmpty')}</p>
        )}
      </aside>
    </div>
  )
}
