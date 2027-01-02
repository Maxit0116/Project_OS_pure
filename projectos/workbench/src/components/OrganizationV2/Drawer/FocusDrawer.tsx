import { useI18n } from '../../../i18n'
import { useOrganizationV2Store } from '../state/organizationV2Store'
import BlueprintArchive from './BlueprintArchive'
import CleanCloneWorkspace from './CleanCloneWorkspace'
import styles from './FocusDrawer.module.css'

export default function FocusDrawer() {
  const { ts, locale } = useI18n()
  const lang = locale === 'zh' ? 'zh' : 'en'
  const mode = useOrganizationV2Store((s) => s.focusDrawerMode)
  const snapshot = useOrganizationV2Store((s) => s.snapshot)
  const selectedBlueprintId = useOrganizationV2Store((s) => s.selectedBlueprintId)
  const selectedCloneId = useOrganizationV2Store((s) => s.selectedCloneId)
  const closeFocusDrawer = useOrganizationV2Store((s) => s.closeFocusDrawer)
  const selectBlueprint = useOrganizationV2Store((s) => s.selectBlueprint)
  const selectClone = useOrganizationV2Store((s) => s.selectClone)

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

      <div className={styles.modeSwitch} role="group" aria-label={ts('organizationV2.drawer.modeSwitch')}>
        <button
          type="button"
          className={styles.modeBtn}
          aria-pressed={mode === 'blueprint_archive'}
          data-drawer-mode="blueprint_archive"
          disabled={!selectedBlueprintId}
          onClick={() => {
            if (selectedBlueprintId) selectBlueprint(selectedBlueprintId)
          }}
        >
          {ts('organizationV2.drawer.blueprintArchive')}
        </button>
        <button
          type="button"
          className={styles.modeBtn}
          aria-pressed={mode === 'clean_clone'}
          data-drawer-mode="clean_clone"
          disabled={!selectedCloneId && !clone}
          onClick={() => {
            if (selectedCloneId) selectClone(selectedCloneId)
          }}
        >
          {ts('organizationV2.drawer.cleanClone')}
        </button>
      </div>

      <div className={styles.body}>
        {mode === 'blueprint_archive' && blueprint ? <BlueprintArchive blueprint={blueprint} /> : null}
        {mode === 'clean_clone' && clone ? <CleanCloneWorkspace clone={clone} /> : null}
        {mode === 'blueprint_archive' && !blueprint ? (
          <div className={styles.placeholder}>{ts('organizationV2.drawer.missingBlueprint')}</div>
        ) : null}
        {mode === 'clean_clone' && !clone ? (
          <div className={styles.placeholder}>{ts('organizationV2.drawer.missingClone')}</div>
        ) : null}
      </div>
    </aside>
  )
}
