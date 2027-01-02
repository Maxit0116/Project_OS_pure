import { useI18n } from '../../../i18n'
import type { DecisionActionId, OrgDecisionCard } from '../state/types'
import styles from './Triage.module.css'

interface Props {
  card: OrgDecisionCard
  onAction: (action: DecisionActionId) => void
  onSpotlight: () => void
}

export default function DecisionCard({ card, onAction, onSpotlight }: Props) {
  const { ts, locale } = useI18n()
  const lang = locale === 'zh' ? 'zh' : 'en'

  return (
    <article
      className={styles.card}
      data-decision-card={card.id}
      data-variant={card.variant}
      data-severity={card.severity}
      data-status={card.status}
    >
      <button type="button" className={styles.spotlightHit} onClick={onSpotlight}>
        <div className={styles.cardMeta}>
          <span className={styles.variant}>{ts(`organizationV2.triage.variant.${card.variant}`)}</span>
          <span className={styles.severity} data-severity={card.severity}>
            {ts(`organizationV2.triage.severity.${card.severity}`)}
          </span>
        </div>
        <h3 className={styles.cardTitle}>{card.title[lang]}</h3>
        <p className={styles.cardBody}>{card.body[lang]}</p>
        <div className={styles.recommend}>
          <strong>{ts('organizationV2.triage.recommended')}</strong>
          <span>{card.recommendedOption[lang]}</span>
          <span className={styles.rationale}>{card.rationale[lang]}</span>
        </div>
      </button>
      <div className={styles.actions}>
        <button
          type="button"
          className={styles.accept}
          data-decision-action="accept"
          onClick={() => onAction('accept')}
        >
          {ts('organizationV2.triage.accept')}
        </button>
        <button
          type="button"
          className={styles.reject}
          data-decision-action="reject"
          onClick={() => onAction('reject')}
        >
          {ts('organizationV2.triage.reject')}
        </button>
        <button
          type="button"
          className={styles.askMore}
          data-decision-action="ask_more"
          onClick={() => onAction('ask_more')}
        >
          {ts('organizationV2.triage.askMore')}
        </button>
      </div>
    </article>
  )
}
