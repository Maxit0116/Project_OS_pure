import { useI18n } from '../../../i18n'
import { useOrganizationV2Store } from '../state/organizationV2Store'
import styles from './FocusDrawer.module.css'

/** Wave 1 placeholder shell — Wave 2 fills Blueprint Archive + Clean Clone Workspace. */
export default function FocusDrawer() {
  const { ts, locale } = useI18n()
  const lang = locale === 'zh' ? 'zh' : 'en'
  const mode = useOrganizationV2Store((s) => s.focusDrawerMode)
  const snapshot = useOrganizationV2Store((s) => s.snapshot)
  const selectedBlueprintId = useOrganizationV2Store((s) => s.selectedBlueprintId)
  const selectedCloneId = useOrganizationV2Store((s) => s.selectedCloneId)
  const closeFocusDrawer = useOrganizationV2Store((s) => s.closeFocusDrawer)

  if (!mode) return null

  const blueprint = snapshot.blueprints.find((b) => b.id === selectedBlueprintId)
  const clone = snapshot.clones.find((c) => c.id === selectedCloneId)

  const title =
    mode === 'blueprint_archive'
      ? ts('organizationV2.drawer.blueprintArchive')
      : ts('organizationV2.drawer.cleanClone')

  const subtitle =
    mode === 'blueprint_archive'
      ? blueprint?.displayName[lang] ?? selectedBlueprintId
      : clone?.title ?? selectedCloneId

  return (
    <aside
      className={styles.root}
      data-organization-focus-drawer={mode}
      aria-label={title}
    >
      <div className={styles.header}>
        <div>
          <div className={styles.title}>{title}</div>
          <div className={styles.subtitle}>{subtitle}</div>
        </div>
        <button
          type="button"
          className={styles.close}
          aria-label={ts('common.close')}
          onClick={closeFocusDrawer}
        >
          ×
        </button>
      </div>
      <div className={styles.body}>
        <div className={styles.placeholder} data-organization-focus-placeholder="">
          <strong>{ts('organizationV2.drawer.wave2Title')}</strong>
          <span>{ts('organizationV2.drawer.wave2Body')}</span>
        </div>
      </div>
    </aside>
  )
}
