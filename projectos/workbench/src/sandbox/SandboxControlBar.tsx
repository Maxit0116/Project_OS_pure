import {
  SANDBOX_MODULES,
  type SandboxModuleId,
  type SandboxUiState,
} from './fixtures/moduleFixtures'
import styles from './SandboxControlBar.module.css'

export type SandboxViewMode = 'integrated' | 'module'

interface Props {
  collapsed: boolean
  onCollapsedChange: (collapsed: boolean) => void
  viewMode: SandboxViewMode
  onViewModeChange: (mode: SandboxViewMode) => void
  activeModule: SandboxModuleId
  onActiveModuleChange: (moduleId: SandboxModuleId) => void
  uiState: SandboxUiState
  onUiStateChange: (state: SandboxUiState) => void
  theme: 'system' | 'light' | 'dark'
  onThemeChange: (theme: 'system' | 'light' | 'dark') => void
}

const UI_STATES: SandboxUiState[] = ['populated', 'empty', 'loading', 'error']
const THEMES = ['system', 'light', 'dark'] as const

export default function SandboxControlBar({
  collapsed,
  onCollapsedChange,
  viewMode,
  onViewModeChange,
  activeModule,
  onActiveModuleChange,
  uiState,
  onUiStateChange,
  theme,
  onThemeChange,
}: Props) {
  return (
    <aside
      className={`${styles.bar} ${collapsed ? styles.barCollapsed : ''}`}
      data-sandbox-control-bar=""
      aria-label="Sandbox control bar"
    >
      <div className={styles.row}>
        <span className={styles.brand}>Frontend UI Sandbox</span>
        <div className={styles.modeGroup} role="group" aria-label="View mode">
          <span className={styles.label}>Mode</span>
          <button
            type="button"
            className={`${styles.chip} ${viewMode === 'integrated' ? styles.chipActive : ''}`}
            aria-pressed={viewMode === 'integrated'}
            onClick={() => onViewModeChange('integrated')}
          >
            Full Workbench
          </button>
          <button
            type="button"
            className={`${styles.chip} ${viewMode === 'module' ? styles.chipActive : ''}`}
            aria-pressed={viewMode === 'module'}
            onClick={() => onViewModeChange('module')}
          >
            Module Showcase
          </button>
        </div>
        <button
          type="button"
          className={styles.toggle}
          aria-expanded={!collapsed}
          onClick={() => onCollapsedChange(!collapsed)}
        >
          {collapsed ? 'Expand' : 'Collapse'}
        </button>
      </div>

      {!collapsed ? (
        <>
          <div className={styles.row}>
            <div className={styles.stateGroup} role="group" aria-label="UI state">
              <span className={styles.label}>State</span>
              {UI_STATES.map((state) => (
                <button
                  key={state}
                  type="button"
                  className={`${styles.chip} ${uiState === state ? styles.chipActive : ''}`}
                  aria-pressed={uiState === state}
                  onClick={() => onUiStateChange(state)}
                >
                  {state}
                </button>
              ))}
            </div>
            <div className={styles.stateGroup} role="group" aria-label="Theme">
              <span className={styles.label}>Theme</span>
              {THEMES.map((value) => (
                <button
                  key={value}
                  type="button"
                  className={`${styles.chip} ${theme === value ? styles.chipActive : ''}`}
                  aria-pressed={theme === value}
                  onClick={() => onThemeChange(value)}
                >
                  {value}
                </button>
              ))}
            </div>
          </div>

          {viewMode === 'module' ? (
            <div className={styles.row}>
              <div className={styles.moduleGroup} role="group" aria-label="Modules">
                <span className={styles.label}>Module</span>
                {SANDBOX_MODULES.map((module) => (
                  <button
                    key={module.id}
                    type="button"
                    className={`${styles.chip} ${activeModule === module.id ? styles.chipActive : ''}`}
                    aria-pressed={activeModule === module.id}
                    title={module.description}
                    onClick={() => onActiveModuleChange(module.id)}
                  >
                    {module.label}
                  </button>
                ))}
              </div>
            </div>
          ) : (
            <p className={styles.hint}>
              Atlas Commerce OS · zero-backend mock workspace using real Workbench components.
            </p>
          )}
        </>
      ) : null}
    </aside>
  )
}
