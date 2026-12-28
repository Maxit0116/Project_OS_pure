import { FunctionMapIcon } from '../ui/customIcons'
import {
  Bug,
  CheckCircle2,
  XCircle,
} from 'lucide-react'
import type { LabFinding, LabSession } from '@contracts/index'
import { useI18n } from '../../i18n'
import Button from '../ui/Button'
import Checkbox from '../ui/Checkbox'
import TextInput from '../ui/TextInput'
import LabChecklistSection from './LabChecklistSection'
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
  onAddAcceptanceItem: (text?: string) => void
  onUpdateAcceptanceItemText: (itemId: string, text: string) => void
  onRemoveAcceptanceItem: (itemId: string) => void
  onToggleDebugListItem?: (findingId: string) => void
  onDismissFinding?: (findingId: string) => void
  onHandoffFinding?: (findingId: string) => void
  /** Optional Deep Diagnose (legacy hypothesize/instrument pipeline) on a finding. */
  onDeepDiagnoseFinding?: (findingId: string) => void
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
  onAddAcceptanceItem,
  onUpdateAcceptanceItemText,
  onRemoveAcceptanceItem,
  onToggleDebugListItem,
  onDismissFinding,
  onHandoffFinding,
  onDeepDiagnoseFinding,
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

  return (
    <div
      className={compact ? styles.panelBodyCompact : undefined}
      data-testid="product-lab-panel-body"
    >
      <LabChecklistSection
        session={session}
        onToggleItem={onToggleAcceptanceItem}
        onAddItem={onAddAcceptanceItem}
        onUpdateItemText={onUpdateAcceptanceItemText}
        onRemoveItem={onRemoveAcceptanceItem}
      />

      {!compact ? (
        <p className={styles.muted}>
          {phase === 'bootstrapping'
            ? ts('productLab.card.bootstrapHint')
            : phase === 'experiencing'
              ? ts('productLab.card.experienceHint')
              : phase === 'reviewing'
                ? ts('productLab.card.reviewHint')
                : ts('productLab.card.fixHint')}
        </p>
      ) : null}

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
                      <span className={styles.check}>
                        <Checkbox
                          checked={inDraft}
                          aria-label={finding.title}
                          onCheckedChange={() => onToggleDebugListItem(finding.id)}
                        />
                      </span>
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
                          <FunctionMapIcon size={14} />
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
                          {onDeepDiagnoseFinding ? (
                            <Button
                              size="sm"
                              variant="secondary"
                              onClick={() => void onDeepDiagnoseFinding(finding.id)}
                            >
                              {ts('productLab.deepDiagnose')}
                            </Button>
                          ) : null}
                          {onDismissFinding ? (
                            <Button
                              size="sm"
                              variant="secondary"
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
