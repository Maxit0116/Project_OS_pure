import { useEffect, useMemo, useState } from 'react'
import { Pencil, Plus, Trash2 } from 'lucide-react'
import { useI18n } from '../../i18n'
import {
  agentSubjectKey,
  channelSubjectKey,
  personSubjectKey,
  squadSubjectKey,
  workSubjectKey,
  type ChatContextSubjectKey,
  type ChatThread,
} from '../../notifications/collaborationChatTypes'
import {
  agentById,
  channelById,
  displayNameForParticipant,
  personById,
} from '../../notifications/collaborationDirectory'
import { useCollaborationChatStore } from '../../state/collaborationChatStore'
import TextArea from '../ui/TextArea'
import TextInput from '../ui/TextInput'
import styles from './CollaborationChatPanel.module.css'

function subjectKeyForThread(thread: ChatThread): ChatContextSubjectKey | null {
  if (thread.agentId) return agentSubjectKey(thread.agentId)
  if (thread.personId) return personSubjectKey(thread.personId)
  if (thread.channelId) return channelSubjectKey(thread.channelId)
  if (thread.kind === 'squad') return squadSubjectKey(thread.id)
  if (thread.kind === 'work') return workSubjectKey(thread.id)
  return null
}

function headingForThread(thread: ChatThread): string {
  if (thread.agentId) return agentById(thread.agentId)?.displayName ?? thread.title
  if (thread.personId) return personById(thread.personId)?.displayName ?? thread.title
  if (thread.channelId) {
    const channel = channelById(thread.channelId)
    return channel ? `#${channel.title}` : thread.title
  }
  return thread.title
}

export default function ChatContextRail({ thread }: { thread: ChatThread | null }) {
  const { ts } = useI18n()
  const profiles = useCollaborationChatStore((s) => s.profiles)
  const tasks = useCollaborationChatStore((s) => s.tasks)
  const getContextProfile = useCollaborationChatStore((s) => s.getContextProfile)
  const updateContextSection = useCollaborationChatStore((s) => s.updateContextSection)
  const addCustomContextSection = useCollaborationChatStore((s) => s.addCustomContextSection)
  const removeContextSection = useCollaborationChatStore((s) => s.removeContextSection)
  const advanceTask = useCollaborationChatStore((s) => s.advanceTask)

  const subjectKey = thread ? subjectKeyForThread(thread) : null
  const profile = useMemo(
    () => (subjectKey ? getContextProfile(subjectKey) : null),
    [subjectKey, profiles, getContextProfile],
  )

  const threadTasks = useMemo(
    () => (thread ? tasks.filter((task) => task.threadId === thread.id) : []),
    [tasks, thread],
  )

  const [editing, setEditing] = useState(false)
  const [draftTitles, setDraftTitles] = useState<Record<string, string>>({})
  const [draftBodies, setDraftBodies] = useState<Record<string, string>>({})

  useEffect(() => {
    setEditing(false)
    setDraftTitles({})
    setDraftBodies({})
  }, [subjectKey])

  if (!thread || !subjectKey || !profile) {
    return (
      <aside className={styles.context} aria-label={ts('notificationCenter.chat.contextLabel')}>
        <p className={styles.contextLine}>{ts('notificationCenter.chat.contextEmpty')}</p>
      </aside>
    )
  }

  const person = thread.personId ? personById(thread.personId) : undefined
  const agent = thread.agentId ? agentById(thread.agentId) : undefined
  const channel = thread.channelId ? channelById(thread.channelId) : undefined

  const beginEdit = () => {
    const titles: Record<string, string> = {}
    const bodies: Record<string, string> = {}
    for (const section of profile.sections) {
      titles[section.id] = section.title
      bodies[section.id] = section.body
    }
    setDraftTitles(titles)
    setDraftBodies(bodies)
    setEditing(true)
  }

  const saveEdit = () => {
    for (const section of profile.sections) {
      const title = draftTitles[section.id] ?? section.title
      const body = draftBodies[section.id] ?? section.body
      if (title !== section.title || body !== section.body) {
        updateContextSection(subjectKey, section.id, { title, body })
      }
    }
    setEditing(false)
  }

  const cancelEdit = () => {
    setEditing(false)
    setDraftTitles({})
    setDraftBodies({})
  }

  return (
    <aside className={styles.context} aria-label={ts('notificationCenter.chat.contextLabel')}>
      <header className={styles.contextHeader}>
        <div className={styles.contextHeadingBlock}>
          <h3 className={styles.contextTitle}>{headingForThread(thread)}</h3>
          {person ? (
            <p className={styles.contextSub}>
              {person.roleTags
                .map((role) => ts(`notificationCenter.chat.role.${role}`))
                .join(' · ')}
              {person.githubLogin ? ` · @${person.githubLogin}` : ''}
            </p>
          ) : null}
          {agent ? (
            <p className={styles.contextSub}>
              {ts('notificationCenter.chat.agentBadge')} · {agent.roleLabel} ·{' '}
              {agent.departmentLabel}
            </p>
          ) : null}
          {thread.kind === 'squad' ? (
            <p className={styles.contextSub}>{ts('notificationCenter.chat.squadBadge')}</p>
          ) : null}
          {channel?.repoKey ? <p className={styles.contextSub}>{channel.repoKey}</p> : null}
          {thread.repoKey && !channel ? (
            <p className={styles.contextSub}>{thread.repoKey}</p>
          ) : null}
        </div>
        {editing ? (
          <div className={styles.contextEditActions}>
            <button type="button" className={styles.contextTextBtn} onClick={saveEdit}>
              {ts('notificationCenter.chat.contextSave')}
            </button>
            <button type="button" className={styles.contextTextBtn} onClick={cancelEdit}>
              {ts('notificationCenter.chat.contextCancel')}
            </button>
          </div>
        ) : (
          <button
            type="button"
            className={styles.contextIconBtn}
            aria-label={ts('notificationCenter.chat.contextEdit')}
            onClick={beginEdit}
          >
            <Pencil size={12} strokeWidth={1.75} aria-hidden />
          </button>
        )}
      </header>

      <div className={styles.contextSections}>
        {profile.sections.map((section) => (
          <section key={section.id} className={styles.contextBlock}>
            {editing ? (
              <TextInput
                size="sm"
                fieldClassName={styles.contextField}
                value={draftTitles[section.id] ?? section.title}
                onChange={(event) =>
                  setDraftTitles((prev) => ({ ...prev, [section.id]: event.target.value }))
                }
                aria-label={ts('notificationCenter.chat.contextSectionTitle')}
              />
            ) : (
              <h4 className={styles.contextBlockTitle}>{section.title}</h4>
            )}
            {editing ? (
              <TextArea
                size="sm"
                resize="none"
                fieldClassName={styles.contextField}
                value={draftBodies[section.id] ?? section.body}
                rows={Math.min(
                  8,
                  Math.max(3, (draftBodies[section.id] ?? section.body).split('\n').length + 1),
                )}
                onChange={(event) =>
                  setDraftBodies((prev) => ({ ...prev, [section.id]: event.target.value }))
                }
                aria-label={ts('notificationCenter.chat.contextSectionBody')}
              />
            ) : (
              <p className={styles.contextBlockBody}>{section.body || '—'}</p>
            )}
            {editing && !section.builtin ? (
              <button
                type="button"
                className={styles.contextRemoveBtn}
                onClick={() => {
                  removeContextSection(subjectKey, section.id)
                  setDraftTitles((prev) => {
                    const next = { ...prev }
                    delete next[section.id]
                    return next
                  })
                  setDraftBodies((prev) => {
                    const next = { ...prev }
                    delete next[section.id]
                    return next
                  })
                }}
              >
                <Trash2 size={11} strokeWidth={1.75} aria-hidden />
                {ts('notificationCenter.chat.contextRemoveSection')}
              </button>
            ) : null}
          </section>
        ))}
      </div>

      {threadTasks.length > 0 ? (
        <section className={styles.contextBlock}>
          <h4 className={styles.contextBlockTitle}>{ts('notificationCenter.chat.taskBoard')}</h4>
          <ul className={styles.taskList}>
            {threadTasks.map((task) => (
              <li key={task.id} className={styles.taskItem}>
                <div className={styles.taskMain}>
                  <span className={styles.taskTitle}>{task.title}</span>
                  <span className={styles.taskMeta}>
                    {displayNameForParticipant(task.assigneeId)} ·{' '}
                    {ts(`notificationCenter.chat.taskStatus.${task.status}`)}
                  </span>
                </div>
                {task.status !== 'done' && task.status !== 'cancelled' ? (
                  <button
                    type="button"
                    className={styles.contextTextBtn}
                    onClick={() => advanceTask(task.id)}
                  >
                    {ts('notificationCenter.chat.taskAdvance')}
                  </button>
                ) : null}
              </li>
            ))}
          </ul>
        </section>
      ) : null}

      {editing ? (
        <button
          type="button"
          className={styles.contextAddBtn}
          onClick={() => {
            const id = addCustomContextSection(subjectKey, {
              title: ts('notificationCenter.chat.contextNewSectionTitle'),
              body: '',
            })
            setDraftTitles((prev) => ({
              ...prev,
              [id]: ts('notificationCenter.chat.contextNewSectionTitle'),
            }))
            setDraftBodies((prev) => ({ ...prev, [id]: '' }))
          }}
        >
          <Plus size={12} strokeWidth={1.75} aria-hidden />
          {ts('notificationCenter.chat.contextAddSection')}
        </button>
      ) : null}

      {!editing && channel ? (
        <ul className={styles.memberList}>
          {channel.memberIds.map((id) => (
            <li key={id}>{displayNameForParticipant(id)}</li>
          ))}
        </ul>
      ) : null}

      {!editing && thread.kind === 'squad' && thread.squad ? (
        <ul className={styles.memberList}>
          {thread.squad.memberIds.map((id) => (
            <li key={id}>
              {displayNameForParticipant(id)}
              {agentById(id) ? ` · ${ts('notificationCenter.chat.agentBadge')}` : ''}
            </li>
          ))}
        </ul>
      ) : null}
    </aside>
  )
}
