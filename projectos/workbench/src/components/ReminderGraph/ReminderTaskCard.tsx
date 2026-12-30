import { Check, ChevronDown, ChevronRight, Trash2 } from 'lucide-react'
import {
  createReminderItemId,
  type ReminderChecklistItem,
  type ReminderTimelineItem,
} from '@contracts/index'
import { useReminderGraphStore } from '../../state/reminderGraphStore'
import Checkbox from '../ui/Checkbox'
import { statusLabel } from './ReminderTimelineRow'
import styles from './ReminderDayView.module.css'

interface Props {
  item: ReminderTimelineItem
  ts: (key: string, vars?: Record<string, string>) => string
  onAssignAway?: () => void
  preview?: 'added' | 'changed'
}

/** Prefer persisted checklist; otherwise split summary into checkable requirement lines. */
function resolveRequirementRows(item: ReminderTimelineItem): ReminderChecklistItem[] {
  if ((item.checklist?.length ?? 0) > 0) return item.checklist ?? []
  const summary = item.summary?.trim()
  if (!summary) return []
  const lines = summary
    .split(/\n+/)
    .map((line) => line.replace(/^[-*•]\s+/, '').trim())
    .filter(Boolean)
  const texts = lines.length > 0 ? lines : [summary]
  return texts.map((text, index) => ({
    id: `summary_line_${index}`,
    text,
    done: false,
  }))
}

export default function ReminderTaskCard({ item, ts, onAssignAway, preview }: Props) {
  const selectedId = useReminderGraphStore((s) => s.selectedId)
  const expandedSummaryIds = useReminderGraphStore((s) => s.expandedSummaryIds)
  const busy = useReminderGraphStore((s) => s.busy)
  const selectItem = useReminderGraphStore((s) => s.selectItem)
  const toggleSummaryExpanded = useReminderGraphStore((s) => s.toggleSummaryExpanded)
  const openDetail = useReminderGraphStore((s) => s.openDetail)
  const setChecklist = useReminderGraphStore((s) => s.setChecklist)
  const completeMilestone = useReminderGraphStore((s) => s.completeMilestone)

  const expanded = expandedSummaryIds.includes(item.id)
  const selected = selectedId === item.id
  const requirements = resolveRequirementRows(item)
  const canExpand = requirements.length > 0
  const ExpandIcon = expanded ? ChevronDown : ChevronRight

  const persistToggle = (entryId: string) => {
    if ((item.checklist?.length ?? 0) > 0) {
      const next = (item.checklist ?? []).map((row) =>
        row.id === entryId ? { ...row, done: !row.done } : row,
      )
      void setChecklist(item.id, next)
      return
    }
    // First interaction: materialize summary lines into a real checklist.
    const next = requirements.map((row) => ({
      id: createReminderItemId('chk'),
      text: row.text,
      done: row.id === entryId ? !row.done : row.done,
    }))
    void setChecklist(item.id, next)
  }

  return (
    <div
      className={`${styles.taskCard} ${selected ? styles.taskCardSelected : ''} ${
        expanded ? styles.taskCardExpanded : ''
      } ${preview === 'added' ? styles.taskCardPreviewAdded : ''} ${
        preview === 'changed' ? styles.taskCardPreviewChanged : ''
      }`}
      data-reminder-task={item.id}
      onClick={() => selectItem(item.id)}
      onDoubleClick={(event) => {
        event.preventDefault()
        void openDetail(item.id)
      }}
      title={ts('chat.reminderGraph.rowHint')}
    >
      <div className={styles.taskHeader}>
        <button
          type="button"
          className={styles.iconButton}
          aria-expanded={canExpand ? expanded : undefined}
          aria-label={
            expanded
              ? ts('chat.reminderGraph.collapseSummary')
              : ts('chat.reminderGraph.expandSummary')
          }
          disabled={!canExpand}
          onClick={(event) => {
            event.stopPropagation()
            selectItem(item.id)
            if (canExpand) toggleSummaryExpanded(item.id)
          }}
        >
          <ExpandIcon className={styles.expandIcon} size={14} aria-hidden />
        </button>
        <div className={styles.taskMain}>
          <p className={styles.taskTitle}>{item.title}</p>
          <div className={styles.taskMeta}>
            <span className={styles.chip}>{statusLabel(item, ts)}</span>
            <span className={styles.chip}>{ts(`chat.reminderGraph.kind.${item.kind}`)}</span>
          </div>
        </div>
        {item.kind === 'milestone' || onAssignAway ? (
          <div className={styles.taskActions}>
            {item.kind === 'milestone' ? (
              <button
                type="button"
                className={styles.iconButton}
                aria-label={
                  item.milestoneStatus === 'passed'
                    ? ts('chat.reminderGraph.uncompleteMilestone')
                    : ts('chat.reminderGraph.completeMilestone')
                }
                title={
                  item.milestoneStatus === 'passed'
                    ? ts('chat.reminderGraph.uncompleteMilestone')
                    : ts('chat.reminderGraph.completeMilestone')
                }
                disabled={busy}
                onClick={(event) => {
                  event.stopPropagation()
                  void completeMilestone(item.id, item.milestoneStatus !== 'passed')
                }}
              >
                <Check size={14} aria-hidden />
              </button>
            ) : null}
            {onAssignAway ? (
              <button
                type="button"
                className={styles.iconButton}
                aria-label={ts('chat.reminderGraph.removeFromSession')}
                title={ts('chat.reminderGraph.removeFromSession')}
                disabled={busy}
                onClick={(event) => {
                  event.stopPropagation()
                  onAssignAway()
                }}
              >
                <Trash2 size={14} aria-hidden />
              </button>
            ) : null}
          </div>
        ) : null}
      </div>

      {expanded && canExpand ? (
        <div
          className={styles.summaryPanel}
          onClick={(event) => event.stopPropagation()}
          onDoubleClick={(event) => event.stopPropagation()}
        >
          <ul className={styles.checklist}>
            {requirements.map((entry) => (
              <li
                key={entry.id}
                className={`${styles.checklistItem} ${
                  entry.done ? styles.checklistItemDone : ''
                }`}
              >
                <Checkbox
                  className={styles.checklistLabel}
                  checked={entry.done}
                  disabled={busy}
                  aria-label={entry.text}
                  onCheckedChange={() => persistToggle(entry.id)}
                  label={<span className={styles.checklistText}>{entry.text}</span>}
                />
              </li>
            ))}
          </ul>
        </div>
      ) : null}
    </div>
  )
}
