import { useI18n } from '../../../i18n'
import { useOrganizationV2Store } from '../state/organizationV2Store'
import styles from './Triage.module.css'

/** Compact enterprise primitive badges — Triage / Canvas chrome, not node clutter. */
export default function EnterprisePrimitivesStrip() {
  const { ts } = useI18n()
  const gates = useOrganizationV2Store((s) => s.snapshot.gates)
  const blackboard = useOrganizationV2Store((s) => s.snapshot.blackboard)
  const warRooms = useOrganizationV2Store((s) => s.snapshot.warRooms)
  const budgetAlerts = useOrganizationV2Store((s) => s.snapshot.budgetAlerts)
  const spotlightDecision = useOrganizationV2Store((s) => s.spotlightDecision)

  const openCircuit = gates.filter((g) => g.status === 'circuit_open')
  const openRooms = warRooms.filter((w) => w.status === 'open' || w.status === 'summarizing')
  const hardAlerts = budgetAlerts.filter((a) => a.level === 'hard' || a.kind === 'alert')
  const softAlerts = budgetAlerts.filter((a) => a.level === 'soft' && a.kind === 'warning')

  if (
    openCircuit.length === 0 &&
    openRooms.length === 0 &&
    hardAlerts.length === 0 &&
    softAlerts.length === 0 &&
    blackboard.length === 0
  ) {
    return null
  }

  return (
    <div className={styles.enterpriseStrip} data-enterprise-primitives="" role="status">
      {openCircuit.map((gate) => (
        <button
          key={gate.id}
          type="button"
          className={styles.enterpriseBadge}
          data-primitive="gate"
          data-gate-status={gate.status}
          aria-label={ts('organizationV2.primitives.gateCircuit', {
            attempts: gate.attemptCount,
            max: gate.maxRetries,
          })}
          onClick={() => spotlightDecision({ cloneId: gate.cloneId })}
        >
          {ts('organizationV2.primitives.gateCircuitShort')}
        </button>
      ))}
      {hardAlerts.map((alert) => (
        <button
          key={`hard_${alert.cloneId}`}
          type="button"
          className={styles.enterpriseBadge}
          data-primitive="budget"
          data-budget-level="hard"
          onClick={() => spotlightDecision({ cloneId: alert.cloneId })}
        >
          {ts('organizationV2.primitives.budgetHard')}
        </button>
      ))}
      {softAlerts.map((alert) => (
        <button
          key={`soft_${alert.cloneId}`}
          type="button"
          className={styles.enterpriseBadge}
          data-primitive="budget"
          data-budget-level="soft"
          onClick={() => spotlightDecision({ cloneId: alert.cloneId })}
        >
          {ts('organizationV2.primitives.budgetSoft')}
        </button>
      ))}
      {blackboard.slice(0, 3).map((entry) => (
        <span
          key={entry.id}
          className={styles.enterpriseBadge}
          data-primitive="blackboard"
          data-bb-type={entry.contentType}
          title={entry.key}
        >
          {ts('organizationV2.primitives.blackboard', { key: entry.key })}
        </span>
      ))}
      {openRooms.map((room) => (
        <span
          key={room.id}
          className={styles.enterpriseBadge}
          data-primitive="war_room"
          data-war-room-status={room.status}
        >
          {ts('organizationV2.primitives.warRoom', { title: room.title })}
        </span>
      ))}
    </div>
  )
}
