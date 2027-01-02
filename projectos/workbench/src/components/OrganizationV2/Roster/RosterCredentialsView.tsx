import { useI18n } from '../../../i18n'
import { useOrganizationV2Store } from '../state/organizationV2Store'
import styles from './RosterCredentialsView.module.css'

export default function RosterCredentialsView() {
  const { ts, locale } = useI18n()
  const lang = locale === 'zh' ? 'zh' : 'en'
  const snapshot = useOrganizationV2Store((s) => s.snapshot)
  const selectBlueprint = useOrganizationV2Store((s) => s.selectBlueprint)
  const expandPod = useOrganizationV2Store((s) => s.expandPod)
  const setViewMode = useOrganizationV2Store((s) => s.setViewMode)
  const beginSpawnClone = useOrganizationV2Store((s) => s.beginSpawnClone)

  const podName = (podId: string) =>
    snapshot.pods.find((p) => p.id === podId)?.name[lang] ?? podId

  return (
    <div className={styles.root} data-organization-roster="">
      <table className={styles.table}>
        <thead>
          <tr>
            <th>{ts('organizationV2.roster.bot')}</th>
            <th>{ts('organizationV2.roster.pod')}</th>
            <th>{ts('organizationV2.roster.trust')}</th>
            <th>{ts('organizationV2.roster.passRate')}</th>
            <th>{ts('organizationV2.roster.experience')}</th>
            <th>{ts('organizationV2.roster.charter')}</th>
            <th>{ts('organizationV2.roster.privacy')}</th>
            <th>{ts('organizationV2.roster.clones')}</th>
            <th>{ts('organizationV2.roster.actions')}</th>
          </tr>
        </thead>
        <tbody>
          {snapshot.blueprints.map((bp) => {
            const active = snapshot.clones.filter((c) => c.blueprintId === bp.id)
            return (
              <tr key={bp.id} data-roster-row={bp.id}>
                <td>
                  <div className={styles.botCell}>
                    <span className={styles.botName}>{bp.displayName[lang]}</span>
                    <span className={styles.botRole}>{bp.roleLabel[lang]}</span>
                  </div>
                </td>
                <td>{podName(bp.podId)}</td>
                <td>
                  {bp.verifiedCredentialLabel} · {bp.trustTier}
                </td>
                <td>{Math.round(bp.passRate * 100)}%</td>
                <td>{bp.experienceCount}</td>
                <td>{bp.charterRuleCount}</td>
                <td>
                  <span className={bp.privacyOptIn ? styles.privacyOn : styles.privacyOff}>
                    {bp.privacyOptIn
                      ? ts('organizationV2.roster.optIn')
                      : ts('organizationV2.roster.optOut')}
                  </span>
                </td>
                <td>
                  <span className={styles.statusDots} aria-label={String(active.length)}>
                    {active.length === 0 ? '0' : null}
                    {active.map((c) => (
                      <span key={c.id} className={styles.dot} data-status={c.status} title={c.title} />
                    ))}
                  </span>
                </td>
                <td>
                  <div className={styles.actions}>
                    <button
                      type="button"
                      className={`${styles.cta} ${styles.ctaPrimary}`}
                      onClick={() => {
                        expandPod(bp.podId)
                        selectBlueprint(bp.id)
                        setViewMode('command_map')
                        void beginSpawnClone(bp.id)
                      }}
                    >
                      {ts('organizationV2.roster.hireClone')}
                    </button>
                    <button
                      type="button"
                      className={styles.cta}
                      onClick={() => selectBlueprint(bp.id)}
                    >
                      {ts('organizationV2.roster.swap')}
                    </button>
                  </div>
                </td>
              </tr>
            )
          })}
        </tbody>
      </table>
    </div>
  )
}
