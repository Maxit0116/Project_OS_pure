import { useMemo, useState } from 'react'
import { Bot, Hash, Send, Sparkles, Users, UserRound } from 'lucide-react'
import { isThreadCaptureEnabled } from '../../../../services/reminder-graph/chat-digest.js'
import { useI18n } from '../../i18n'
import {
  buildChatDirectory,
  displayNameForParticipant,
  installedAgents,
  SELF_PERSON_ID,
  MOCK_PEOPLE,
} from '../../notifications/collaborationDirectory'
import type { DirectoryLens } from '../../notifications/collaborationChatTypes'
import { useCollaborationChatStore } from '../../state/collaborationChatStore'
import { useTeamBoardStore } from '../../state/teamBoardStore'
import Button from '../ui/Button'
import Checkbox from '../ui/Checkbox'
import TextArea from '../ui/TextArea'
import TextInput from '../ui/TextInput'
import BoardDigestProposalCard from './BoardDigestProposalCard'
import ChatContextRail from './ChatContextRail'
import styles from './CollaborationChatPanel.module.css'

const LENSES: DirectoryLens[] = ['repo', 'org', 'role', 'agents', 'direct']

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
  const tasks = useCollaborationChatStore((s) => s.tasks)
  const activeThreadId = useCollaborationChatStore((s) => s.activeThreadId)
  const setLens = useCollaborationChatStore((s) => s.setLens)
  const openThread = useCollaborationChatStore((s) => s.openThread)
  const sendMessage = useCollaborationChatStore((s) => s.sendMessage)
  const createSquad = useCollaborationChatStore((s) => s.createSquad)
  const assignTask = useCollaborationChatStore((s) => s.assignTask)
  const advanceTask = useCollaborationChatStore((s) => s.advanceTask)
  const threadPolicies = useTeamBoardStore((s) => s.document.threadPolicies)
  const digestSchedule = useTeamBoardStore((s) => s.document.schedule)
  const setThreadCaptureEnabled = useTeamBoardStore((s) => s.setThreadCaptureEnabled)

  const [draft, setDraft] = useState('')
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

  const nodes = useMemo(() => buildChatDirectory(lens, threads), [lens, threads])
  const activeThread = threads.find((thread) => thread.id === activeThreadId) ?? null
  const transcript = useMemo(
    () =>
      messages
        .filter((message) => message.threadId === activeThreadId)
        .sort((a, b) => a.createdAt - b.createdAt),
    [messages, activeThreadId],
  )

  const assignable = useMemo(() => {
    if (!activeThread) return installedAgents()
    const ids = new Set(activeThread.memberIds)
    const agents = installedAgents().filter(
      (agent) => ids.has(agent.id) || activeThread.agentId === agent.id,
    )
    return agents.length > 0 ? agents : installedAgents()
  }, [activeThread])

  const onSend = () => {
    if (!activeThreadId) return
    sendMessage(activeThreadId, draft)
    setDraft('')
  }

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
      body: draft.trim() || taskTitle,
      assigneeId: taskAssignee,
    })
    setTaskOpen(false)
    setTaskTitle('')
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
        <div className={styles.sidebarActions}>
          <button type="button" className={styles.sidebarActionBtn} onClick={() => setSquadOpen(true)}>
            <Users size={12} strokeWidth={1.75} aria-hidden />
            {ts('notificationCenter.chat.newSquad')}
          </button>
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
            const Icon =
              node.kind === 'channel'
                ? Hash
                : node.kind === 'agent'
                  ? Bot
                  : node.kind === 'squad'
                    ? Users
                    : UserRound
            return (
              <li key={node.id}>
                <button
                  type="button"
                  className={`${styles.sidebarItem} ${selected ? styles.sidebarItemSelected : ''}`}
                  style={{ paddingLeft: 8 + node.depth * 12 }}
                  onClick={() => openThread(node.threadId!)}
                >
                  <Icon size={12} strokeWidth={1.75} aria-hidden />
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
              {activeThread.agentId ? (
                <span className={styles.threadMeta}>{ts('notificationCenter.chat.agentBadge')}</span>
              ) : null}
              {activeThread.kind === 'squad' ? (
                <span className={styles.threadMeta}>{ts('notificationCenter.chat.squadBadge')}</span>
              ) : null}
              {activeThread.repoKey ? (
                <span className={styles.threadMeta}>{activeThread.repoKey}</span>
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
                    title={ts('teamBoard.threadToggle.tooltip')}
                    onClick={() => void setThreadCaptureEnabled(activeThread.id, !enabled)}
                  >
                    <Sparkles size={11} strokeWidth={1.75} aria-hidden />
                    {enabled
                      ? ts('teamBoard.threadToggle.on')
                      : ts('teamBoard.threadToggle.off')}
                  </button>
                )
              })() : null}
            </header>
            <div className={styles.transcript}>
              {transcript.length === 0 ? (
                <p className={styles.empty}>{ts('notificationCenter.chat.emptyThread')}</p>
              ) : (
                transcript.map((message) => {
                  if (message.kind === 'board_digest_proposal' && message.proposalId) {
                    return (
                      <div key={message.id} className={styles.proposalWrap}>
                        <BoardDigestProposalCard proposalId={message.proposalId} />
                      </div>
                    )
                  }
                  const mine = message.authorId === SELF_PERSON_ID
                  const author =
                    message.authorId === 'system'
                      ? ts('notificationCenter.chat.systemAuthor')
                      : displayNameForParticipant(message.authorId)
                  const task = message.taskId
                    ? tasks.find((item) => item.id === message.taskId)
                    : undefined
                  return (
                    <article
                      key={message.id}
                      className={`${styles.bubble} ${mine ? styles.bubbleMine : ''} ${
                        message.kind === 'task_card' || message.kind === 'agent_event'
                          ? styles.bubbleTask
                          : ''
                      }`}
                    >
                      <header className={styles.bubbleMeta}>
                        <span>{author}</span>
                        <span>{formatTime(message.createdAt)}</span>
                      </header>
                      {message.cardTitle ? (
                        <p className={styles.card}>{message.cardTitle}</p>
                      ) : null}
                      <p className={styles.bubbleBody}>{message.body}</p>
                      {task && task.status !== 'done' && task.status !== 'cancelled' ? (
                        <button
                          type="button"
                          className={styles.taskInlineBtn}
                          onClick={() => advanceTask(task.id)}
                        >
                          {ts('notificationCenter.chat.taskAdvance')} ·{' '}
                          {ts(`notificationCenter.chat.taskStatus.${task.status}`)}
                        </button>
                      ) : null}
                    </article>
                  )
                })
              )}
            </div>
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
            <form
              className={styles.composer}
              onSubmit={(event) => {
                event.preventDefault()
                onSend()
              }}
            >
              <button
                type="button"
                className={styles.assignBtn}
                onClick={() => {
                  setTaskAssignee(assignable[0]?.id ?? 'agent_fe_specialist')
                  setTaskTitle(draft)
                  setTaskOpen(true)
                }}
              >
                {ts('notificationCenter.chat.assignTask')}
              </button>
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
                  <span>{person.displayName}</span>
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
