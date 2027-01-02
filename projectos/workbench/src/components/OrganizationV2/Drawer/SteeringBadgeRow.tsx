import { useI18n } from '../../../i18n'
import type { CloneId, SteeringClass } from '../state/types'
import styles from './FocusDrawer.module.css'

interface Props {
  steeringClass?: SteeringClass
  forkedCloneId?: CloneId
  onOpenFork?: (cloneId: CloneId) => void
}

export default function SteeringBadgeRow({ steeringClass, forkedCloneId, onOpenFork }: Props) {
  const { ts } = useI18n()
  if (!steeringClass || steeringClass === 'conflict_gate') return null

  if (steeringClass === 'live_steer') {
    return (
      <span className={styles.steerBadge} data-steering-badge="live_steer">
        {ts('organizationV2.steering.liveSteer')}
      </span>
    )
  }

  if (steeringClass === 'append') {
    return (
      <span className={styles.steerBadge} data-steering-badge="append">
        {ts('organizationV2.steering.append')}
      </span>
    )
  }

  return (
    <button
      type="button"
      className={`${styles.steerBadge} ${styles.steerBadgeButton}`}
      data-steering-badge="auto_fork"
      data-forked-clone={forkedCloneId ?? ''}
      onClick={() => {
        if (forkedCloneId) onOpenFork?.(forkedCloneId)
      }}
    >
      {ts('organizationV2.steering.autoFork')}
    </button>
  )
}
