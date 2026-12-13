import { useI18n } from '../../i18n'
import { useSessionWorkspaceStore } from '../../state/sessionWorkspaceStore'
import PresentationModeToggle from './PresentationModeToggle'
import SettingsGroup from './SettingsGroup'
import SettingsRow from './SettingsRow'
import TextInput from '../ui/TextInput'
import styles from './SettingsPanel.module.css'

export default function SessionWorkspaceSettingsSection() {
  const { ts } = useI18n()
  const preferences = useSessionWorkspaceStore((s) => s.preferences)
  const setPreferences = useSessionWorkspaceStore((s) => s.setPreferences)

  return (
    <SettingsGroup label={ts('settings.sessionWorkspace.group')}>
      <SettingsRow
        title={ts('settings.sessionWorkspace.maxNestDepth')}
        description={ts('settings.sessionWorkspace.maxNestDepthDesc')}
      >
        <TextInput
          type="number"
          min={1}
          max={8}
          value={String(preferences.maxNestDepth)}
          aria-label={ts('settings.sessionWorkspace.maxNestDepth')}
          onChange={(event) => {
            const next = Number(event.target.value)
            void setPreferences({ maxNestDepth: next })
          }}
        />
      </SettingsRow>
      <PresentationModeToggle
        checked={preferences.autoOrganizeEnabled}
        label={ts('settings.sessionWorkspace.autoOrganize')}
        description={ts('settings.sessionWorkspace.autoOrganizeDesc')}
        onChange={(autoOrganizeEnabled) => {
          void setPreferences({ autoOrganizeEnabled })
        }}
      />
      <p className={styles.affinityBudget}>{ts('settings.sessionWorkspace.depthHint')}</p>
    </SettingsGroup>
  )
}
