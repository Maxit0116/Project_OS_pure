import { useI18n } from '../../../i18n'
import { useOrganizationV2Store } from '../state/organizationV2Store'
import type { OrgBlueprint } from '../state/types'
import styles from './FocusDrawer.module.css'

interface Props {
  blueprint: OrgBlueprint
}

const TIER_ORDER = ['org', 'pod', 'blueprint', 'clone_patch'] as const

export default function BlueprintArchive({ blueprint }: Props) {
  const { ts, locale } = useI18n()
  const lang = locale === 'zh' ? 'zh' : 'en'
  const snapshot = useOrganizationV2Store((s) => s.snapshot)
  const beginSpawnClone = useOrganizationV2Store((s) => s.beginSpawnClone)

  const orgRules = snapshot.orgRules
  const podRules = snapshot.podRules[blueprint.podId] ?? []
  const layers = [
    { tier: 'org' as const, rules: orgRules },
    { tier: 'pod' as const, rules: podRules },
    { tier: 'blueprint' as const, rules: blueprint.charterRules },
  ]

  return (
    <div className={styles.archive} data-blueprint-archive={blueprint.id}>
      <section className={styles.section}>
        <div className={styles.sectionTitle}>{ts('organizationV2.archive.credentials')}</div>
        <div className={styles.credGrid}>
          <div>
            <div className={styles.statValue}>{blueprint.verifiedCredentialLabel}</div>
            <div className={styles.statLabel}>
              {ts('organizationV2.verifiedRuns', { count: blueprint.verifiedRuns })}
            </div>
          </div>
          <div>
            <div className={styles.statValue}>{Math.round(blueprint.passRate * 100)}%</div>
            <div className={styles.statLabel}>{ts('organizationV2.roster.passRate')}</div>
          </div>
          <div>
            <div className={styles.statValue}>{blueprint.trustTier}</div>
            <div className={styles.statLabel}>{ts('organizationV2.roster.trust')}</div>
          </div>
          <div>
            <div className={styles.statValue}>{blueprint.versionLabel}</div>
            <div className={styles.statLabel}>{ts('organizationV2.archive.version')}</div>
          </div>
        </div>
        <p className={styles.prompt}>{blueprint.oneSentencePrompt[lang]}</p>
      </section>

      <section className={styles.section}>
        <div className={styles.sectionTitle}>{ts('organizationV2.archive.experience')}</div>
        <ul className={styles.list}>
          {blueprint.experienceLedger.map((entry) => (
            <li key={entry.id} data-experience-entry={entry.id}>
              <span>+{entry.delta}</span>
              <span>{entry.label[lang]}</span>
              <span className={styles.muted}>{entry.atLabel}</span>
            </li>
          ))}
        </ul>
      </section>

      <section className={styles.section} data-charter-inheritance="">
        <div className={styles.sectionTitle}>{ts('organizationV2.archive.charterInheritance')}</div>
        {layers.map((layer) => (
          <div key={layer.tier} className={styles.charterTier} data-charter-tier={layer.tier}>
            <div className={styles.tierLabel}>
              {ts(`organizationV2.archive.tier.${layer.tier}`)}
            </div>
            <ul className={styles.list}>
              {layer.rules.map((rule) => (
                <li
                  key={rule.id}
                  data-charter-rule={rule.id}
                  data-forbid-override={rule.overridePolicy === 'forbid_override' ? 'true' : 'false'}
                  className={
                    rule.overridePolicy === 'forbid_override' ? styles.lockedRule : undefined
                  }
                >
                  <span>{rule.statement}</span>
                  {rule.overridePolicy === 'forbid_override' ? (
                    <span className={styles.lockBadge}>
                      {ts('organizationV2.archive.forbidOverride')}
                    </span>
                  ) : (
                    <span className={styles.muted}>{rule.overridePolicy}</span>
                  )}
                </li>
              ))}
            </ul>
          </div>
        ))}
        <div className={styles.muted}>
          {ts('organizationV2.archive.tierOrder', { order: TIER_ORDER.join(' → ') })}
        </div>
      </section>

      <section className={styles.section}>
        <div className={styles.sectionTitle}>{ts('organizationV2.archive.playbooks')}</div>
        <ul className={styles.list}>
          {blueprint.playbookLoops.map((loop) => (
            <li key={loop.id} data-playbook-loop={loop.id}>
              <span>{loop.name[lang]}</span>
              <span className={styles.muted}>
                {ts('organizationV2.archive.steps', { count: loop.stepCount })}
              </span>
            </li>
          ))}
        </ul>
      </section>

      <section className={styles.section}>
        <div className={styles.sectionTitle}>{ts('organizationV2.archive.history')}</div>
        <ul className={styles.list}>
          {blueprint.historicalClones.length === 0 ? (
            <li className={styles.muted}>{ts('organizationV2.archive.noHistory')}</li>
          ) : (
            blueprint.historicalClones.map((item) => (
              <li key={item.id} data-historical-clone={item.id}>
                <span>{item.title}</span>
                <span className={styles.muted}>
                  {item.outcome} · {item.closedAtLabel}
                </span>
              </li>
            ))
          )}
        </ul>
      </section>

      <div className={styles.archiveCta}>
        <button
          type="button"
          className={styles.primaryCta}
          data-spawn-clone-cta=""
          onClick={() => void beginSpawnClone(blueprint.id)}
        >
          {ts('organizationV2.archive.spawnClone')}
        </button>
      </div>
    </div>
  )
}
