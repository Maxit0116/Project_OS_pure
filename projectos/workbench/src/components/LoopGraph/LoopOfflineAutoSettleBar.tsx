import { useI18n } from '../../i18n'
import { useLoopGraphStore } from '../../state/loopGraphStore'
import styles from './LoopOfflineAutoSettleBar.module.css'

/**
 * Non-blocking top bar after startup/reopen offline auto-settle when there are
 * failed/conflict/pending items. Silent on full success (silentSuccess).
 */
export function LoopOfflineAutoSettleBarView({
  settledCount,
  pendingCount,
  failedOrConflictCount,
  onOpen,
  onDismiss,
}: {
  settledCount: number
  pendingCount: number
  failedOrConflictCount: number
  onOpen: () => void
  onDismiss: () => void
}) {
  const { ts } = useI18n()
  const pendingOrFailed = pendingCount + failedOrConflictCount
  return (
    <div
      className={styles.bar}
      data-loop-offline-auto-settle-bar=""
      role="status"
    >
      <button
        type="button"
        className={styles.message}
        onClick={onOpen}
        data-loop-offline-auto-settle-open=""
      >
        {ts('chat.loopGraph.recover.autoSettleBar', {
          settled: String(settledCount),
          pending: String(pendingOrFailed),
        })}
      </button>
      <button
        type="button"
        className={styles.dismiss}
        onClick={onDismiss}
        aria-label={ts('chat.loopGraph.recover.autoSettleDismiss')}
        data-loop-offline-auto-settle-dismiss=""
      >
        ×
      </button>
    </div>
  )
}

export default function LoopOfflineAutoSettleBar() {
  const summary = useLoopGraphStore((s) => s.offlineAutoSettleSummary)
  const dismissed = useLoopGraphStore((s) => s.offlineAutoSettleBarDismissed)
  const dismiss = useLoopGraphStore((s) => s.dismissOfflineAutoSettleBar)
  const openRecover = useLoopGraphStore(
    (s) => s.openRecoverSettleFromAutoSettleBar,
  )

  if (!summary || dismissed) return null
  if (summary.silentSuccess) return null
  if (summary.failedOrConflictCount === 0 && summary.pendingCount === 0) {
    return null
  }

  return (
    <LoopOfflineAutoSettleBarView
      settledCount={summary.settledCount}
      pendingCount={summary.pendingCount}
      failedOrConflictCount={summary.failedOrConflictCount}
      onOpen={() => openRecover()}
      onDismiss={() => dismiss()}
    />
  )
}
