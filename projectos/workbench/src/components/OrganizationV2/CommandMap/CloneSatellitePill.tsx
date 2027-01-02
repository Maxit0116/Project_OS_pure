import { useI18n } from '../../../i18n'
import type { OrgClone } from '../state/types'
import styles from './CommandMap.module.css'

interface Props {
  clone: OrgClone
  selected: boolean
  spotlightDimmed?: boolean
  spotlightFocused?: boolean
  onSelect: () => void
}

function budgetTone(clone: OrgClone): 'ok' | 'warn' | 'danger' {
  const ratio = clone.budget.usedTokens / Math.max(1, clone.budget.softTokenLimit)
  if (ratio >= 1) return 'danger'
  if (ratio >= 0.75) return 'warn'
  return 'ok'
}

export default function CloneSatellitePill({
  clone,
  selected,
  spotlightDimmed = false,
  spotlightFocused = false,
  onSelect,
}: Props) {
  const { ts } = useI18n()
  const tone = budgetTone(clone)
  const fill = Math.min(100, Math.round((clone.budget.usedTokens / clone.budget.hardTokenLimit) * 100))

  return (
    <button
      type="button"
      className={styles.pill}
      data-selected={selected ? 'true' : 'false'}
      data-clone-pill={clone.id}
      data-spotlight-dimmed={spotlightDimmed ? 'true' : 'false'}
      data-spotlight-focused={spotlightFocused ? 'true' : 'false'}
      aria-pressed={selected}
      onClick={(event) => {
        event.stopPropagation()
        onSelect()
      }}
    >
      <span className={styles.pillTop}>
        <span className={styles.pillTitle}>{clone.title}</span>
        <span
          className={styles.statusDot}
          data-status={clone.status}
          aria-label={ts(`organizationV2.cloneStatus.${clone.status}`)}
        />
      </span>
      <span className={styles.pillMeta}>
        <span>{clone.loopBadge ?? clone.deadlineLabel ?? '—'}</span>
        <span>{clone.deadlineLabel ?? ''}</span>
      </span>
      <span className={styles.budgetTrack} aria-hidden>
        <span className={styles.budgetFill} data-tone={tone} style={{ width: `${fill}%` }} />
      </span>
    </button>
  )
}
