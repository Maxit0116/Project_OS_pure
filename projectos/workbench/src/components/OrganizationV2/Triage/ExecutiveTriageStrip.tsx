import { useMemo } from 'react'
import { useI18n } from '../../../i18n'
import { selectOpenDecisions, useOrganizationV2Store } from '../state/organizationV2Store'
import type { DecisionSeverity } from '../state/types'
import DecisionCard from './DecisionCard'
import styles from './Triage.module.css'

const SEVERITY_RANK: Record<DecisionSeverity, number> = {
  irreversible_high_risk: 3,
  recommended: 2,
  nice_to_have: 1,
}

export default function ExecutiveTriageStrip() {
  const { ts, locale } = useI18n()
  const lang = locale === 'zh' ? 'zh' : 'en'
  const openDecisions = useOrganizationV2Store(selectOpenDecisions)
  const briefing = useOrganizationV2Store((s) => s.snapshot.executiveBriefing)
  const expanded = useOrganizationV2Store((s) => s.triageExpanded)
  const setTriageExpanded = useOrganizationV2Store((s) => s.setTriageExpanded)
  const resolveDecision = useOrganizationV2Store((s) => s.resolveDecision)
  const spotlightDecision = useOrganizationV2Store((s) => s.spotlightDecision)

  const sorted = useMemo(
    () =>
      [...openDecisions].sort(
        (a, b) => SEVERITY_RANK[b.severity] - SEVERITY_RANK[a.severity],
      ),
    [openDecisions],
  )
  const top = sorted.slice(0, 3)
  const highest = sorted[0]

  return (
    <section
      className={styles.strip}
      data-executive-triage-strip=""
      data-expanded={expanded ? 'true' : 'false'}
      data-open-count={openDecisions.length}
    >
      <button
        type="button"
        className={styles.stripToggle}
        aria-expanded={expanded}
        data-triage-toggle=""
        onClick={() => setTriageExpanded(!expanded)}
      >
        <div className={styles.stripLead}>
          <span className={styles.stripTitle}>{ts('organizationV2.triage.title')}</span>
          <span className={styles.stripBrief}>
            {briefing.leadBotName[lang]} · {briefing.summary[lang]}
          </span>
        </div>
        <div className={styles.stripStats}>
          <span className={styles.countBadge} data-open-decisions="">
            {ts('organizationV2.triage.openCount', { count: openDecisions.length })}
          </span>
          {highest ? (
            <span className={styles.severityPill} data-highest-severity={highest.severity}>
              {ts(`organizationV2.triage.severity.${highest.severity}`)}
            </span>
          ) : null}
        </div>
      </button>

      {expanded ? (
        <div className={styles.stack} data-triage-stack="">
          {top.map((card) => (
            <DecisionCard
              key={card.id}
              card={card}
              onAction={(action) => void resolveDecision(card.id, action)}
              onSpotlight={() => spotlightDecision(card.spotlight)}
            />
          ))}
          {sorted.length > 3 ? (
            <div className={styles.more} data-triage-more="">
              {ts('organizationV2.triage.viewAll', { count: sorted.length })}
            </div>
          ) : null}
          {sorted.length === 0 ? (
            <div className={styles.empty}>{ts('organizationV2.triage.empty')}</div>
          ) : null}
        </div>
      ) : null}
    </section>
  )
}
