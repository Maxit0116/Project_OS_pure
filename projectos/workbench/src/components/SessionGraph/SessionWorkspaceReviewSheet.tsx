import { useEffect, useMemo, useState } from 'react'
import { X } from 'lucide-react'
import type { SessionWorkspacePlan } from '@contracts/index'
import { useI18n } from '../../i18n'
import { useSessionWorkspaceStore } from '../../state/sessionWorkspaceStore'
import Checkbox from '../ui/Checkbox'
import styles from './SessionGraphCenterSheet.module.css'

interface Props {
  plan: SessionWorkspacePlan
}

export default function SessionWorkspaceReviewSheet({ plan }: Props) {
  const { ts } = useI18n()
  const applyPlan = useSessionWorkspaceStore((s) => s.applyPlan)
  const dismissPlan = useSessionWorkspaceStore((s) => s.dismissPlan)
  const [accepted, setAccepted] = useState<Record<string, boolean>>({})
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    const next: Record<string, boolean> = {}
    for (const item of plan.items) next[item.id] = item.defaultChecked
    setAccepted(next)
  }, [plan])

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') dismissPlan()
    }
    document.addEventListener('keydown', onKeyDown)
    return () => document.removeEventListener('keydown', onKeyDown)
  }, [dismissPlan])

  const acceptedCount = useMemo(
    () => plan.items.filter((item) => accepted[item.id]).length,
    [accepted, plan.items],
  )

  return (
    <div
      className={styles.backdrop}
      role="presentation"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) dismissPlan()
      }}
    >
      <div
        className={styles.sheet}
        role="dialog"
        aria-modal="true"
        aria-label={ts('chat.sessionGraph.workspace.reviewTitle')}
      >
        <header className={styles.header}>
          <div className={styles.headerText}>
            <h2 className={styles.title}>{ts('chat.sessionGraph.workspace.reviewTitle')}</h2>
            <p className={styles.subtitle}>{ts('chat.sessionGraph.workspace.reviewSubtitle')}</p>
          </div>
          <button
            type="button"
            className={styles.closeButton}
            aria-label={ts('chat.sessionGraph.workspace.reviewClose')}
            onClick={() => dismissPlan()}
          >
            <X size={16} aria-hidden />
          </button>
        </header>
        {plan.items.length === 0 ? (
          <div className={styles.empty}>{ts('chat.sessionGraph.workspace.reviewEmpty')}</div>
        ) : (
          <ul className={styles.list}>
            {plan.items.map((item) => (
              <li key={item.id} className={styles.row} style={{ gridTemplateColumns: '20px 1fr' }}>
                <Checkbox
                  className={styles.rowCheckbox}
                  checked={Boolean(accepted[item.id])}
                  onCheckedChange={(next) =>
                    setAccepted((current) => ({
                      ...current,
                      [item.id]: next,
                    }))
                  }
                  aria-label={item.title}
                />
                <div className={styles.rowBody}>
                  <div className={styles.rowTitle}>
                    {ts(`chat.sessionGraph.workspace.action.${item.action}`)} · {item.title}
                  </div>
                </div>
              </li>
            ))}
          </ul>
        )}
        <footer className={styles.footer}>
          <button type="button" className={styles.secondaryButton} onClick={() => dismissPlan()}>
            {ts('chat.sessionGraph.workspace.reviewSkip')}
          </button>
          <button
            type="button"
            className={styles.primaryButton}
            disabled={busy || acceptedCount === 0}
            onClick={() => {
              setBusy(true)
              void applyPlan(
                plan.graphId,
                plan.items.filter((item) => accepted[item.id]).map((item) => item.id),
              ).finally(() => setBusy(false))
            }}
          >
            {ts('chat.sessionGraph.workspace.reviewConfirm', { count: acceptedCount })}
          </button>
        </footer>
      </div>
    </div>
  )
}
