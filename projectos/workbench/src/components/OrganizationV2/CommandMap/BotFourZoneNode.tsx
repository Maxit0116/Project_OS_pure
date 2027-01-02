import { useI18n } from '../../../i18n'
import { isSpotlightDimmed, isSpotlightFocused } from '../camera/focusContextCamera'
import type { OrgBlueprint, OrgClone, SpotlightTarget } from '../state/types'
import CloneSatellitePill from './CloneSatellitePill'
import styles from './CommandMap.module.css'

interface Props {
  blueprint: OrgBlueprint
  clones: OrgClone[]
  selected: boolean
  selectedCloneId: string | null
  locale: 'en' | 'zh'
  spotlightDimmed?: boolean
  spotlightFocused?: boolean
  spotlight?: SpotlightTarget | null
  onSelectBlueprint: () => void
  onSelectClone: (cloneId: OrgClone['id']) => void
}

export default function BotFourZoneNode({
  blueprint,
  clones,
  selected,
  selectedCloneId,
  locale,
  spotlightDimmed = false,
  spotlightFocused = false,
  spotlight = null,
  onSelectBlueprint,
  onSelectClone,
}: Props) {
  const { ts } = useI18n()
  const name = blueprint.displayName[locale]
  const role = blueprint.roleLabel[locale]

  return (
    <article
      className={styles.botNode}
      data-bot-node={blueprint.id}
      data-selected={selected ? 'true' : 'false'}
      data-spotlight-dimmed={spotlightDimmed ? 'true' : 'false'}
      data-spotlight-focused={spotlightFocused ? 'true' : 'false'}
      tabIndex={0}
      role="button"
      aria-pressed={selected}
      onClick={onSelectBlueprint}
      onKeyDown={(event) => {
        if (event.key === 'Enter' || event.key === ' ') {
          event.preventDefault()
          onSelectBlueprint()
        }
      }}
    >
      <div className={styles.zone}>
        <span className={styles.zoneLabel}>{ts('organizationV2.zones.identity')}</span>
        <div className={styles.zoneValue}>{name}</div>
        <div className={styles.zoneMeta}>{role}</div>
      </div>
      <div className={styles.zone}>
        <span className={styles.zoneLabel}>{ts('organizationV2.zones.credentials')}</span>
        <div className={styles.zoneValue}>{blueprint.verifiedCredentialLabel}</div>
        <div className={styles.zoneMeta}>
          {ts('organizationV2.verifiedRuns', { count: blueprint.verifiedRuns })}
        </div>
      </div>
      <div className={styles.zone}>
        <span className={styles.zoneLabel}>{ts('organizationV2.zones.charter')}</span>
        <div className={styles.zoneValue}>
          {ts('organizationV2.charterRules', { count: blueprint.charterRuleCount })}
        </div>
        <div className={styles.zoneMeta}>+{blueprint.recentExperienceDelta} exp</div>
      </div>
      <div className={styles.zone}>
        <span className={styles.zoneLabel}>{ts('organizationV2.zones.capabilities')}</span>
        <div className={styles.zoneValue}>{blueprint.skillIds.slice(0, 2).join(' · ') || '—'}</div>
        <div className={styles.zoneMeta}>{blueprint.domainKind.split('_').join(' ')}</div>
      </div>
      <div className={styles.alertCorner}>
        <span className={styles.alertBadge} aria-label={ts('organizationV2.advisorAlerts')}>
          ⚡ {blueprint.pendingAdvisorAlerts}
        </span>
        <span className={styles.zoneMeta}>{ts('organizationV2.openBlueprintArchive')}</span>
      </div>
      <div className={styles.pillRow} data-clone-pills="">
        {clones.map((clone) => (
          <CloneSatellitePill
            key={clone.id}
            clone={clone}
            selected={selectedCloneId === clone.id}
            spotlightDimmed={isSpotlightDimmed(spotlight, 'clone', clone.id)}
            spotlightFocused={isSpotlightFocused(spotlight, 'clone', clone.id)}
            onSelect={() => onSelectClone(clone.id)}
          />
        ))}
      </div>
    </article>
  )
}
