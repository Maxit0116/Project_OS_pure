import { useEffect } from 'react'
import { useI18n } from '../../i18n'
import { useLoopGraphStore } from '../../state/loopGraphStore'
import styles from './LoopRecoverSettlePanel.module.css'

export type ConnectorOp = {
  instanceId: string
  nodeId: string
  vendorId: string
  displayName: string
  capabilityId: string
  queuedAt: string
  dispatchState?: string
  implStatus: string
  liveStatus: string
  risk?: string
}

export type QueueEntry = {
  dedupeKey: string
  loopId: string
  eventId: string
  eventType: string
  status: string
  enqueuedAt: string
  lastError?: string
}

export type SettleResult = {
  ok: boolean
  code?: string
  message: string
  at: string
}

/**
 * A connector is live only when the catalog verified it against a real account.
 * Everything else (contract_tested / unconfigured / disabled_high_risk) must be
 * presented as not live — the settle path is loopback here, never live SaaS.
 */
export function isConnectorLive(liveStatus: string): boolean {
  return liveStatus === 'live_verified'
}

/** Count entries still eligible for drain (not yet drained / dropped). */
export function countQueuedEvents(entries: QueueEntry[]): number {
  return entries.filter((entry) => entry.status === 'queued').length
}

/** Tone key for a queue entry status chip — drives the status dot color. */
export function queueStatusTone(
  status: string,
): 'succeeded' | 'blocked' | 'pending' {
  if (status === 'drained') return 'succeeded'
  if (status === 'failed') return 'blocked'
  return 'pending'
}

export type LoopRecoverSettlePanelViewProps = {
  offlineEventQueue: QueueEntry[]
  pendingConnectorOps: ConnectorOp[]
  connectorSettleResults: Record<string, SettleResult>
  recoverBusy: boolean
  onRefresh: () => void
  onDrain: () => void
  onSettle: (instanceId: string) => void
}

/**
 * Presentational recover/settle surface — props in, no store. Used by the
 * store-connected wrapper and by SSR-friendly component tests.
 */
export function LoopRecoverSettlePanelView({
  offlineEventQueue,
  pendingConnectorOps,
  connectorSettleResults,
  recoverBusy,
  onRefresh,
  onDrain,
  onSettle,
}: LoopRecoverSettlePanelViewProps) {
  const { ts } = useI18n()
  const queuedCount = countQueuedEvents(offlineEventQueue)

  return (
    <section className={styles.panel} data-loop-recover-settle="">
      <div className={styles.header}>
        <h4 className={styles.heading}>{ts('chat.loopGraph.recover.title')}</h4>
        <button
          type="button"
          className={styles.ghostAction}
          onClick={onRefresh}
          disabled={recoverBusy}
          data-loop-recover-refresh=""
        >
          {ts('chat.loopGraph.recover.refresh')}
        </button>
      </div>
      <p className={styles.loopbackNote} data-loop-recover-loopback-note="">
        {ts('chat.loopGraph.recover.loopbackNote')}
      </p>

      <div className={styles.block} data-loop-recover-queue="">
        <div className={styles.blockHeader}>
          <span className={styles.blockTitle}>
            {ts('chat.loopGraph.recover.offlineQueueTitle')}
          </span>
          <span className={styles.count} data-loop-recover-queued-count="">
            {queuedCount}
          </span>
        </div>
        {offlineEventQueue.length === 0 ? (
          <p className={styles.empty}>
            {ts('chat.loopGraph.recover.offlineQueueEmpty')}
          </p>
        ) : (
          <ul className={styles.list}>
            {offlineEventQueue.slice(-12).map((entry) => (
              <li
                key={entry.dedupeKey}
                className={styles.row}
                data-loop-recover-queue-entry=""
                data-queue-status={entry.status}
              >
                <span
                  className={`${styles.dot} ${styles[`tone_${queueStatusTone(entry.status)}`]}`}
                  aria-hidden
                />
                <span className={styles.rowId}>{entry.eventType}</span>
                <span className={styles.rowStatus}>{entry.status}</span>
                {entry.lastError ? (
                  <span className={styles.rowError}>{entry.lastError}</span>
                ) : null}
              </li>
            ))}
          </ul>
        )}
        <button
          type="button"
          className={styles.action}
          onClick={onDrain}
          disabled={recoverBusy || queuedCount === 0}
          data-loop-recover-drain=""
        >
          {recoverBusy
            ? ts('chat.loopGraph.recover.draining')
            : ts('chat.loopGraph.recover.drain')}
        </button>
      </div>

      <div className={styles.block} data-loop-recover-connectors="">
        <div className={styles.blockHeader}>
          <span className={styles.blockTitle}>
            {ts('chat.loopGraph.recover.connectorOpsTitle')}
          </span>
          <span className={styles.count}>{pendingConnectorOps.length}</span>
        </div>
        {pendingConnectorOps.length === 0 ? (
          <p className={styles.empty}>
            {ts('chat.loopGraph.recover.connectorOpsEmpty')}
          </p>
        ) : (
          <ul className={styles.list}>
            {pendingConnectorOps.map((op) => {
              const live = isConnectorLive(op.liveStatus)
              const settled = connectorSettleResults[op.instanceId]
              return (
                <li
                  key={op.instanceId}
                  className={styles.connectorRow}
                  data-loop-recover-connector-op=""
                  data-connector-vendor={op.vendorId}
                  data-connector-live={live ? 'true' : 'false'}
                >
                  <div className={styles.connectorMeta}>
                    <span className={styles.rowId}>
                      {op.displayName} · {op.capabilityId}
                    </span>
                    <span
                      className={`${styles.badge} ${live ? styles.badgeLive : styles.badgeNotLive}`}
                      data-loop-recover-live-badge=""
                    >
                      {live
                        ? ts('chat.loopGraph.recover.live')
                        : ts('chat.loopGraph.recover.notLive')}
                      {' · '}
                      {op.liveStatus}
                    </span>
                  </div>
                  {settled ? (
                    <p
                      className={`${styles.settleResult} ${settled.ok ? styles.settleOk : styles.settleBlocked}`}
                      data-loop-recover-settle-result=""
                      data-settle-ok={settled.ok ? 'true' : 'false'}
                    >
                      {settled.ok
                        ? ts('chat.loopGraph.recover.settleOk')
                        : `${ts('chat.loopGraph.recover.settleBlocked')}${settled.code ? ` · ${settled.code}` : ''}`}
                      {settled.message && settled.message !== 'ok'
                        ? ` — ${settled.message}`
                        : ''}
                    </p>
                  ) : null}
                  <button
                    type="button"
                    className={styles.action}
                    onClick={() => onSettle(op.instanceId)}
                    disabled={recoverBusy}
                    data-loop-recover-settle=""
                  >
                    {recoverBusy
                      ? ts('chat.loopGraph.recover.settling')
                      : ts('chat.loopGraph.recover.settle')}
                  </button>
                </li>
              )
            })}
          </ul>
        )}
      </div>
    </section>
  )
}

/** Store-connected recover/settle surface for the Run phase. */
export default function LoopRecoverSettlePanel() {
  const activeLoopId = useLoopGraphStore((s) => s.activeLoopId)
  const documentStamp = useLoopGraphStore((s) => s.document?.updatedAt ?? null)
  const offlineEventQueue = useLoopGraphStore((s) => s.offlineEventQueue)
  const pendingConnectorOps = useLoopGraphStore((s) => s.pendingConnectorOps)
  const connectorSettleResults = useLoopGraphStore(
    (s) => s.connectorSettleResults,
  )
  const recoverBusy = useLoopGraphStore((s) => s.recoverBusy)
  const refreshRecoverState = useLoopGraphStore((s) => s.refreshRecoverState)
  const drainOfflineQueue = useLoopGraphStore((s) => s.drainOfflineQueue)
  const settleConnectorOp = useLoopGraphStore((s) => s.settleConnectorOp)

  useEffect(() => {
    void refreshRecoverState()
  }, [refreshRecoverState, activeLoopId, documentStamp])

  return (
    <LoopRecoverSettlePanelView
      offlineEventQueue={offlineEventQueue}
      pendingConnectorOps={pendingConnectorOps}
      connectorSettleResults={connectorSettleResults}
      recoverBusy={recoverBusy}
      onRefresh={() => void refreshRecoverState()}
      onDrain={() => void drainOfflineQueue()}
      onSettle={(instanceId) => void settleConnectorOp(instanceId)}
    />
  )
}
