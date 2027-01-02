import { useEffect } from 'react'
import { useI18n } from '../../i18n'
import { useWorkbenchStore } from '../../state/workbenchStore'
import PodMacroLayer from './CommandMap/PodMacroLayer'
import FocusDrawer from './Drawer/FocusDrawer'
import RosterCredentialsView from './Roster/RosterCredentialsView'
import EnterprisePrimitivesStrip from './Triage/EnterprisePrimitivesStrip'
import ExecutiveTriageStrip from './Triage/ExecutiveTriageStrip'
import { useOrganizationV2Store } from './state/organizationV2Store'
import styles from './OrganizationV2Canvas.module.css'

export default function OrganizationV2Canvas() {
  const { ts, locale } = useI18n()
  const lang = locale === 'zh' ? 'zh' : 'en'
  const projectId = useWorkbenchStore((s) => s.project?.projectId)
  const snapshot = useOrganizationV2Store((s) => s.snapshot)
  const viewMode = useOrganizationV2Store((s) => s.viewMode)
  const zoom = useOrganizationV2Store((s) => s.zoom)
  const setViewMode = useOrganizationV2Store((s) => s.setViewMode)
  const collapseToL1 = useOrganizationV2Store((s) => s.collapseToL1)
  const syncReducedMotion = useOrganizationV2Store((s) => s.syncReducedMotion)
  const clearSpotlight = useOrganizationV2Store((s) => s.clearSpotlight)
  const spotlight = useOrganizationV2Store((s) => s.spotlight)
  const hydrateFromBackend = useOrganizationV2Store((s) => s.hydrateFromBackend)
  const startEventSubscription = useOrganizationV2Store((s) => s.startEventSubscription)
  const stopEventSubscription = useOrganizationV2Store((s) => s.stopEventSubscription)

  useEffect(() => {
    syncReducedMotion()
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return
    const mq = window.matchMedia('(prefers-reduced-motion: reduce)')
    const onChange = () => syncReducedMotion()
    mq.addEventListener?.('change', onChange)
    return () => mq.removeEventListener?.('change', onChange)
  }, [syncReducedMotion])

  useEffect(() => {
    void hydrateFromBackend(projectId)
    startEventSubscription(projectId)
    return () => stopEventSubscription()
  }, [projectId, hydrateFromBackend, startEventSubscription, stopEventSubscription])

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && zoom === 'L2') {
        event.preventDefault()
        if (spotlight) {
          clearSpotlight()
          return
        }
        collapseToL1()
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [zoom, collapseToL1, spotlight, clearSpotlight])

  return (
    <section
      className={styles.root}
      data-organization-v2-canvas=""
      data-view-mode={viewMode}
      data-zoom={zoom}
      data-spotlight={spotlight ? 'true' : 'false'}
      aria-label={ts('centerTabs.organization')}
    >
      <ExecutiveTriageStrip />
      <EnterprisePrimitivesStrip />

      <header className={styles.toolbar}>
        <div className={styles.brandBlock}>
          <div className={styles.brand}>{snapshot.name[lang]}</div>
          <div className={styles.headline}>{ts('organizationV2.headline')}</div>
        </div>
        <div className={styles.viewSwitch} role="group" aria-label={ts('organizationV2.viewSwitch')}>
          <button
            type="button"
            className={styles.viewBtn}
            aria-pressed={viewMode === 'command_map'}
            data-view-toggle="command_map"
            onClick={() => setViewMode('command_map')}
          >
            {ts('organizationV2.views.commandMap')}
          </button>
          <button
            type="button"
            className={styles.viewBtn}
            aria-pressed={viewMode === 'roster_credentials'}
            data-view-toggle="roster_credentials"
            onClick={() => setViewMode('roster_credentials')}
          >
            {ts('organizationV2.views.roster')}
          </button>
        </div>
      </header>

      <div className={styles.stage}>
        {viewMode === 'command_map' ? <PodMacroLayer /> : <RosterCredentialsView />}
        <FocusDrawer />
        <div className={styles.hint}>
          {viewMode === 'command_map'
            ? zoom === 'L1'
              ? ts('organizationV2.hints.l1')
              : ts('organizationV2.hints.l2')
            : ts('organizationV2.hints.roster')}
        </div>
      </div>
    </section>
  )
}
