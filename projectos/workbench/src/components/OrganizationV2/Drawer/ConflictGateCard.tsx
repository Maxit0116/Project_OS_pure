import { useI18n } from '../../../i18n'
import styles from './FocusDrawer.module.css'

interface Props {
  text: string
  onAbandonSwitch: () => void
  onKeepAndFork: () => void
}

export default function ConflictGateCard({ text, onAbandonSwitch, onKeepAndFork }: Props) {
  const { ts } = useI18n()
  return (
    <div className={styles.conflictCard} data-conflict-gate-card="">
      <div className={styles.conflictTitle}>{ts('organizationV2.conflict.title')}</div>
      <p className={styles.conflictBody}>{text}</p>
      <div className={styles.conflictActions}>
        <button
          type="button"
          className={styles.conflictDanger}
          data-conflict-action="abandon_switch"
          onClick={onAbandonSwitch}
        >
          {ts('organizationV2.conflict.abandonSwitch')}
        </button>
        <button
          type="button"
          className={styles.conflictPrimary}
          data-conflict-action="keep_fork"
          onClick={onKeepAndFork}
        >
          {ts('organizationV2.conflict.keepFork')}
        </button>
      </div>
    </div>
  )
}
