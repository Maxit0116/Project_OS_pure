import { useI18n } from '../../i18n'
import { useOrganizationV2Store } from './state/organizationV2Store'
import styles from './OrganizationV2Rail.module.css'

export default function OrganizationV2Rail() {
  const { ts, locale } = useI18n()
  const lang = locale === 'zh' ? 'zh' : 'en'
  const pods = useOrganizationV2Store((s) => s.snapshot.pods)
  const selectedPodId = useOrganizationV2Store((s) => s.selectedPodId)
  const expandedPodId = useOrganizationV2Store((s) => s.expandedPodId)
  const selectPod = useOrganizationV2Store((s) => s.selectPod)
  const expandPod = useOrganizationV2Store((s) => s.expandPod)
  const setViewMode = useOrganizationV2Store((s) => s.setViewMode)

  return (
    <div className={styles.root} data-organization-v2-rail="">
      {pods.map((pod) => {
        const active = selectedPodId === pod.id || expandedPodId === pod.id
        return (
          <button
            key={pod.id}
            type="button"
            className={styles.item}
            data-active={active ? 'true' : 'false'}
            onClick={() => {
              setViewMode('command_map')
              selectPod(pod.id)
            }}
            onDoubleClick={() => {
              setViewMode('command_map')
              expandPod(pod.id)
            }}
          >
            <span className={styles.name}>{pod.name[lang]}</span>
            <span className={styles.meta}>
              {ts('organizationV2.cloneCount', { count: pod.activeCloneIds.length })}
              {pod.advisoryCount > 0 ? ` · ⚡ ${pod.advisoryCount}` : ''}
            </span>
          </button>
        )
      })}
    </div>
  )
}
