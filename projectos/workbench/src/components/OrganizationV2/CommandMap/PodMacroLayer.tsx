import { useMemo } from 'react'
import { useI18n } from '../../../i18n'
import { isSpotlightDimmed, isSpotlightFocused } from '../camera/focusContextCamera'
import {
  selectVisibleSemanticBudget,
  useOrganizationV2Store,
} from '../state/organizationV2Store'
import type { OrgPod } from '../state/types'
import BotFourZoneNode from './BotFourZoneNode'
import styles from './CommandMap.module.css'

function budgetTone(pod: OrgPod): 'ok' | 'warn' | 'danger' {
  const ratio = pod.budget.usedTokens / Math.max(1, pod.budget.softTokenLimit)
  if (ratio >= 1) return 'danger'
  if (ratio >= 0.75) return 'warn'
  return 'ok'
}

function budgetPct(pod: OrgPod): number {
  return Math.min(100, Math.round((pod.budget.usedTokens / pod.budget.hardTokenLimit) * 100))
}

export default function PodMacroLayer() {
  const { ts, locale } = useI18n()
  const lang = locale === 'zh' ? 'zh' : 'en'
  const snapshot = useOrganizationV2Store((s) => s.snapshot)
  const zoom = useOrganizationV2Store((s) => s.zoom)
  const selectedPodId = useOrganizationV2Store((s) => s.selectedPodId)
  const expandedPodId = useOrganizationV2Store((s) => s.expandedPodId)
  const selectedBlueprintId = useOrganizationV2Store((s) => s.selectedBlueprintId)
  const selectedCloneId = useOrganizationV2Store((s) => s.selectedCloneId)
  const selectPod = useOrganizationV2Store((s) => s.selectPod)
  const expandPod = useOrganizationV2Store((s) => s.expandPod)
  const selectBlueprint = useOrganizationV2Store((s) => s.selectBlueprint)
  const selectClone = useOrganizationV2Store((s) => s.selectClone)
  const reduceMotion = useOrganizationV2Store((s) => s.reduceMotion)
  const spotlight = useOrganizationV2Store((s) => s.spotlight)

  const budget = useOrganizationV2Store(selectVisibleSemanticBudget)
  const visibleBlueprintIds = useMemo(
    () => new Set(budget.nodes.filter((n) => n.kind === 'blueprint').map((n) => n.id)),
    [budget.nodes],
  )
  const visibleCloneIds = useMemo(
    () => new Set(budget.nodes.filter((n) => n.kind === 'clone').map((n) => n.id)),
    [budget.nodes],
  )
  const aggregate = budget.nodes.find((n) => n.kind === 'aggregate')

  const leadName = (pod: OrgPod) => {
    const lead = snapshot.blueprints.find((b) => b.id === pod.leadBotId)
    return lead?.displayName[lang] ?? pod.leadBotId
  }

  return (
    <div
      className={styles.map}
      data-organization-command-map=""
      data-zoom={zoom}
      data-semantic-node-count={budget.nodes.length}
      data-reduced-motion={reduceMotion ? 'true' : 'false'}
      data-spotlight-active={spotlight ? 'true' : 'false'}
    >
      <div className={styles.podGrid} data-pod-grid="">
        {snapshot.pods.map((pod) => {
          const expanded = expandedPodId === pod.id
          const dimmed =
            Boolean(expandedPodId && expandedPodId !== pod.id) ||
            isSpotlightDimmed(spotlight, 'pod', pod.id)
          const blueprints = snapshot.blueprints.filter(
            (b) => b.podId === pod.id && (expanded ? visibleBlueprintIds.has(b.id) : true),
          )
          return (
            <section
              key={pod.id}
              className={`${styles.pod} ${reduceMotion ? styles.noMotion : ''}`.trim()}
              data-pod-card={pod.id}
              data-selected={selectedPodId === pod.id ? 'true' : 'false'}
              data-expanded={expanded ? 'true' : 'false'}
              data-dimmed={dimmed ? 'true' : 'false'}
              data-spotlight-dimmed={isSpotlightDimmed(spotlight, 'pod', pod.id) ? 'true' : 'false'}
              aria-expanded={expanded}
              tabIndex={0}
              role="button"
              onClick={() => selectPod(pod.id)}
              onDoubleClick={() => expandPod(pod.id)}
              onKeyDown={(event) => {
                if (event.key === 'Enter') {
                  event.preventDefault()
                  expandPod(pod.id)
                }
              }}
            >
              <div className={styles.podHeader}>
                <div className={styles.podTitle}>
                  <span className={styles.podName}>{pod.name[lang]}</span>
                  <span className={styles.podLead}>{leadName(pod)}</span>
                </div>
                <div className={styles.badgeRow}>
                  <span className={styles.badge}>
                    {ts('organizationV2.cloneCount', { count: pod.activeCloneIds.length })}
                  </span>
                  {pod.advisoryCount > 0 ? (
                    <span className={`${styles.badge} ${styles.badgeWarn}`}>
                      ⚡ {pod.advisoryCount}
                    </span>
                  ) : null}
                </div>
              </div>
              <div className={styles.budgetTrack} aria-hidden>
                <span
                  className={styles.budgetFill}
                  data-tone={budgetTone(pod)}
                  style={{ width: `${budgetPct(pod)}%` }}
                />
              </div>
              <div className={styles.metaRow}>
                <span>{ts('organizationV2.budgetUsed', { pct: budgetPct(pod) })}</span>
                <span>{expanded ? ts('organizationV2.expanded') : ts('organizationV2.expandHint')}</span>
              </div>

              {expanded ? (
                <div className={styles.expansion} data-pod-expansion={pod.id}>
                  <div className={styles.botGrid}>
                    {blueprints.map((blueprint) => (
                      <BotFourZoneNode
                        key={blueprint.id}
                        blueprint={blueprint}
                        clones={snapshot.clones.filter(
                          (c) =>
                            c.blueprintId === blueprint.id &&
                            (visibleCloneIds.size === 0 || visibleCloneIds.has(c.id)),
                        )}
                        selected={selectedBlueprintId === blueprint.id}
                        selectedCloneId={selectedCloneId}
                        locale={lang}
                        spotlightDimmed={isSpotlightDimmed(spotlight, 'blueprint', blueprint.id)}
                        spotlightFocused={isSpotlightFocused(spotlight, 'blueprint', blueprint.id)}
                        spotlight={spotlight}
                        onSelectBlueprint={() => selectBlueprint(blueprint.id)}
                        onSelectClone={selectClone}
                      />
                    ))}
                    {aggregate ? (
                      <div className={styles.aggregate} data-semantic-aggregate="">
                        {aggregate.label}
                      </div>
                    ) : null}
                  </div>
                </div>
              ) : null}
            </section>
          )
        })}
      </div>
    </div>
  )
}
