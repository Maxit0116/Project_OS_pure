import { ArrowLeft } from 'lucide-react'
import MarkdownPreview from '../Markdown/MarkdownPreview'
import Button from '../ui/Button'
import { useReminderGraphStore } from '../../state/reminderGraphStore'
import { useWorkbenchStore } from '../../state/workbenchStore'
import { statusLabel } from './ReminderTimelineRow'
import styles from './ReminderDayView.module.css'

interface Props {
  ts: (key: string, vars?: Record<string, string>) => string
}

export default function ReminderItemDetail({ ts }: Props) {
  const document = useReminderGraphStore((s) => s.document)
  const detailItemId = useReminderGraphStore((s) => s.detailItemId)
  const detailExcerpt = useReminderGraphStore((s) => s.detailExcerpt)
  const detailSourceIndex = useReminderGraphStore((s) => s.detailSourceIndex)
  const detailLoading = useReminderGraphStore((s) => s.detailLoading)
  const closeDetail = useReminderGraphStore((s) => s.closeDetail)
  const setDetailSourceIndex = useReminderGraphStore((s) => s.setDetailSourceIndex)
  const selectFile = useWorkbenchStore((s) => s.selectFile)

  const item = document?.items.find((entry) => entry.id === detailItemId) ?? null
  if (!item) return null

  const sources = item.sourceRefs ?? []

  return (
    <div className={styles.detailRoot}>
      <div className={styles.detailToolbar}>
        <Button type="button" size="sm" variant="secondary" onClick={closeDetail}>
          <ArrowLeft size={14} aria-hidden />
          {ts('chat.reminderGraph.backToDay')}
        </Button>
        {sources[detailSourceIndex] ? (
          <Button
            type="button"
            size="sm"
            variant="secondary"
            onClick={() => void selectFile(sources[detailSourceIndex]!.path)}
          >
            {ts('chat.reminderGraph.openInEditor')}
          </Button>
        ) : null}
      </div>

      <div>
        <h3 className={styles.detailTitle}>{item.title}</h3>
        <p className={styles.detailMeta}>
          {statusLabel(item, ts)}
          {item.summary ? ` · ${item.summary}` : ''}
        </p>
      </div>

      {sources.length > 1 ? (
        <div className={styles.sourceTabs} role="tablist">
          {sources.map((ref, index) => (
            <button
              key={`${ref.path}:${ref.heading ?? index}`}
              type="button"
              role="tab"
              aria-selected={detailSourceIndex === index}
              className={`${styles.sourceTab} ${
                detailSourceIndex === index ? styles.sourceTabActive : ''
              }`}
              onClick={() => void setDetailSourceIndex(index)}
            >
              {ref.heading || ref.path.split('/').pop() || ref.path}
            </button>
          ))}
        </div>
      ) : null}

      <div className={styles.previewPane}>
        {detailLoading ? (
          <p className={styles.previewEmpty}>{ts('chat.reminderGraph.detailLoading')}</p>
        ) : !sources.length ? (
          <p className={styles.previewEmpty}>{ts('chat.reminderGraph.detailNoSource')}</p>
        ) : detailExcerpt?.missing ? (
          <p className={styles.previewEmpty}>{ts('chat.reminderGraph.detailMissing')}</p>
        ) : detailExcerpt?.content ? (
          <>
            {detailExcerpt.truncated ? (
              <p className={styles.truncatedNote}>{ts('chat.reminderGraph.detailTruncated')}</p>
            ) : null}
            <MarkdownPreview
              content={detailExcerpt.content}
              documentPath={detailExcerpt.path}
              onOpenDocument={(path) => void selectFile(path)}
            />
          </>
        ) : (
          <p className={styles.previewEmpty}>{ts('chat.reminderGraph.detailEmpty')}</p>
        )}
      </div>
    </div>
  )
}
