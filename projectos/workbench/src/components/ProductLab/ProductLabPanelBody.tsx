import {
  Bug,
  CheckCircle2,
  Map as MapIcon,
  XCircle,
} from 'lucide-react'
import type { LabFinding, LabSession } from '@contracts/index'
import { useI18n } from '../../i18n'
import Button from '../ui/Button'
import TextInput from '../ui/TextInput'
import styles from './ProductLabCard.module.css'

export interface ProductLabPanelBodyProps {
  session: LabSession
  findings: LabFinding[]
  noteDraft: string
  draftDebugListIds: string[]
  hasWebPreview: boolean
  journeyBusy?: boolean
  compact?: boolean
  onNoteDraftChange: (value: string) => void
  onRecordManualFinding: () => void
  onToggleAcceptanceItem: (itemId: string, done: boolean) => void
  onToggleDebugListItem?: (findingId: string) => void
  onDismissFinding?: (findingId: string) => void
  onHandoffFinding?: (findingId: string) => void
  onMarkVerified?: (findingId: string, fixed: boolean) => void
  onShowFindingOnMap?: (findingId: string) => void
  onBeginReview?: () => void
  onConfirmDebugList?: () => void
  onRunAgentJourney?: () => void
  onEndLab?: () => void
  hideFooter?: boolean
}

/** Shared acceptance / notes / findings body for Lab Card and desktop panel. */
export default function ProductLabPanelBody({
  session,
  findings,
  noteDraft,
  draftDebugListIds,
  hasWebPreview,
  journeyBusy = false,
  compact = false,
  onNoteDraftChange,
  onRecordManualFinding,
  onToggleAcceptanceItem,
  onToggleDebugListItem,
  onDismissFinding,
  onHandoffFinding,
  onMarkVerified,
  onShowFindingOnMap,
  onBeginReview,
  onConfirmDebugList,
  onRunAgentJourney,
  onEndLab,
  hideFooter = false,
}: ProductLabPanelBodyProps) {
  const { ts } = useI18n()
  const phase = session.cardPhase
  const acceptance = session.acceptanceChecklist ?? []

  return (
    <div
      className={compact ? styles.panelBodyCompact : undefined}
      data-testid="product-lab-panel-body"
    >
      {acceptance.length > 0 ? (
        <div className={styles.section} data-testid="product-lab-acceptance">
          <h4 className={styles.sectionTitle}>
            {ts('productLab.card.acceptanceTitle')}
          </h4>
          <p className={styles.muted}>{ts('productLab.card.acceptanceHint')}</p>
          <ul className={styles.needList}>
            {acceptance.map((item) => (
              <li key={item.id}>
                <label className={styles.acceptanceRow}>
                  <input
                    type="checkbox"
                    checked={Boolean(item.done)}
                    onChange={(event) =>
                      onToggleAcceptanceItem(item.id, event.target.checked)
                    }
                  />
                  <span>
                    {item.text}
                    {item.required === false ? null : (
                      <span className={styles.muted}> *</span>
                    )}
                  </span>
                </label>
              </li>
            ))}
          </ul>
        </div>
      ) : null}

      <p className={styles.muted}>
        {phase === 'bootstrapping'
          ? ts('productLab.card.bootstrapHint')
          : phase === 'experiencing'
            ? ts('productLab.card.experienceHint')
            : phase === 'reviewing'
              ? ts('productLab.card.reviewHint')
              : ts('productLab.card.fixHint')}
      </p>

      {(phase === 'experiencing' || phase === 'reviewing' || phase === 'fixing') && (
        <div className={styles.section}>
          <form
            className={styles.noteRow}
            onSubmit={(event) => {
              event.preventDefault()
              onRecordManualFinding()
            }}
          >
            <TextInput
              fieldClassName={styles.noteFieldGrow}
              size="sm"
              value={noteDraft}
              onChange={(event) => onNoteDraftChange(event.target.value)}
              placeholder={ts('productLab.notePlaceholder')}
              aria-label={ts('productLab.notePlaceholder')}
            />
            <Button type="submit" size="sm" disabled={!noteDraft.trim()}>
              {ts('productLab.record')}
            </Button>
          </form>

          <h4 className={styles.sectionTitle}>
            <Bug size={12} aria-hidden /> {ts('productLab.card.findings')}
            {` (${findings.filter((f) => f.status === 'open' || f.status === 'verified_still_broken').length})`}
          </h4>

          {findings.length === 0 ? (
            <p className={styles.muted}>{ts('productLab.emptyFindings')}</p>
          ) : (
            <ul className={styles.findingList}>
              {findings.map((finding) => {
                const inDraft =
                  phase === 'reviewing'
                    ? draftDebugListIds.includes(finding.id)
                    : session.debugListFindingIds?.includes(finding.id) ?? true
                const showHandoff =
                  phase === 'fixing' &&
                  (session.debugListFindingIds?.includes(finding.id) ?? false) &&
                  (finding.status === 'open' ||
                    finding.status === 'verified_still_broken')
                return (
                  <li
                    key={finding.id}
                    className={styles.finding}
                    data-status={finding.status}
                  >
                    {phase === 'reviewing' && onToggleDebugListItem ? (
                      <label className={styles.check}>
                        <input
                          type="checkbox"
                          checked={inDraft}
                          onChange={() => onToggleDebugListItem(finding.id)}
                        />
                      </label>
                    ) : null}
                    <div className={styles.findingMain}>
                      <strong>{finding.title}</strong>
                      <span className={styles.meta}>
                        {ts(
                          `productLab.kind.${finding.kind}` as 'productLab.kind.manual',
                        )}
                        {' · '}
                        {ts(
                          `productLab.findingStatus.${finding.status}` as 'productLab.findingStatus.open',
                        )}
                      </span>
                      {finding.detail ? (
                        <p className={styles.detail}>{finding.detail}</p>
                      ) : null}
                    </div>
                    <div className={styles.rowActions}>
                      {finding.nodeIds.length > 0 && onShowFindingOnMap ? (
                        <button
                          type="button"
                          className={styles.iconBtn}
                          onClick={() => onShowFindingOnMap(finding.id)}
                          title={ts('productLab.showOnMap')}
                        >
                          <MapIcon size={14} />
                        </button>
                      ) : null}
                      {showHandoff && onHandoffFinding ? (
                        <>
                          <Button
                            size="sm"
                            variant="secondary"
                            onClick={() => void onHandoffFinding(finding.id)}
                          >
                            {ts('productLab.fix')}
                          </Button>
                          {onDismissFinding ? (
                            <Button
                              size="sm"
                              variant="ghost"
                              onClick={() => void onDismissFinding(finding.id)}
                            >
                              {ts('productLab.dismiss')}
                            </Button>
                          ) : null}
                        </>
                      ) : null}
                      {(finding.status === 'fix_proposed' ||
                        finding.status === 'handed_off' ||
                        finding.status === 'fix_applied') &&
                      onMarkVerified ? (
                        <>
                          <button
                            type="button"
                            className={styles.iconBtn}
                            onClick={() => void onMarkVerified(finding.id, true)}
                            title={ts('productLab.verifiedFixed')}
                          >
                            <CheckCircle2 size={14} />
                          </button>
                          <button
                            type="button"
                            className={styles.iconBtn}
                            onClick={() => void onMarkVerified(finding.id, false)}
                            title={ts('productLab.stillBroken')}
                          >
                            <XCircle size={14} />
                          </button>
                        </>
                      ) : null}
                    </div>
                  </li>
                )
              })}
            </ul>
          )}
        </div>
      )}

      {!hideFooter ? (
        <div className={styles.footer}>
          {phase === 'experiencing' ? (
            <>
              {onRunAgentJourney ? (
                <Button
                  size="sm"
                  variant="secondary"
                  disabled={journeyBusy || !hasWebPreview}
                  onClick={() => void onRunAgentJourney()}
                  title={
                    hasWebPreview
                      ? ts('productLab.agentJourneyHint')
                      : ts('productLab.agentJourneyUnavailable')
                  }
                >
                  {journeyBusy
                    ? ts('productLab.agentJourneyRunning')
                    : ts('productLab.agentJourney')}
                </Button>
              ) : null}
              {onBeginReview ? (
                <Button size="sm" onClick={() => void onBeginReview()}>
                  {ts('productLab.card.endExperience')}
                </Button>
              ) : null}
            </>
          ) : null}
          {phase === 'reviewing' && onConfirmDebugList ? (
            <Button size="sm" onClick={() => void onConfirmDebugList()}>
              {ts('productLab.card.confirmDebugList', {
                count: draftDebugListIds.length,
              })}
            </Button>
          ) : null}
          {onEndLab ? (
            <Button size="sm" variant="ghost" onClick={() => void onEndLab()}>
              {ts('productLab.end')}
            </Button>
          ) : null}
        </div>
      ) : null}
    </div>
  )
}
