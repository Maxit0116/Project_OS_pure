import { useEffect, useState } from 'react'
import App from '../App'
import { useWorkbenchStore } from '../state/workbenchStore'
import {
  applyThemeToDocument,
  resolveTheme,
  type ThemePreference,
} from '../styles/theme'
import {
  disableAllSandboxSamples,
  enableSandboxModule,
  type SandboxModuleId,
  type SandboxUiState,
} from './fixtures/moduleFixtures'
import { seedSandboxChatSessions } from './fixtures/chatTimelineFixture'
import ModuleShowcase from './ModuleShowcase'
import SandboxControlBar, { type SandboxViewMode } from './SandboxControlBar'
import styles from './SandboxApp.module.css'

export default function SandboxApp() {
  const [collapsed, setCollapsed] = useState(false)
  const [viewMode, setViewMode] = useState<SandboxViewMode>('integrated')
  const [activeModule, setActiveModule] = useState<SandboxModuleId>('workspace-graph')
  const [uiState, setUiState] = useState<SandboxUiState>('populated')
  const [booted, setBooted] = useState(false)

  const themePreference = useWorkbenchStore((s) => s.themePreference)
  const setThemePreference = useWorkbenchStore((s) => s.setThemePreference)
  const setResolvedTheme = useWorkbenchStore((s) => s.setResolvedTheme)
  const openSampleWorkspace = useWorkbenchStore((s) => s.openSampleWorkspace)
  const phase = useWorkbenchStore((s) => s.phase)
  const setErrorPhase = () => {
    useWorkbenchStore.setState({
      phase: 'error',
      error: 'Sandbox error-state fixture — no backend failure occurred.',
      loadingMessage: null,
    })
  }

  useEffect(() => {
    let cancelled = false
    void (async () => {
      seedSandboxChatSessions(useWorkbenchStore.getState().locale)
      await openSampleWorkspace()
      if (!cancelled) setBooted(true)
    })()
    return () => {
      cancelled = true
    }
  }, [openSampleWorkspace])

  useEffect(() => {
    if (viewMode !== 'module') {
      void disableAllSandboxSamples()
      return
    }
    if (uiState !== 'populated') {
      void disableAllSandboxSamples()
      return
    }
    void enableSandboxModule(activeModule)
  }, [viewMode, activeModule, uiState])

  useEffect(() => {
    if (!booted) return
    if (uiState === 'loading') {
      useWorkbenchStore.setState({
        phase: 'loading',
        loadingMessage: 'Sandbox loading-state fixture…',
        error: null,
      })
      return
    }
    if (uiState === 'error') {
      setErrorPhase()
      return
    }
    if (phase !== 'ready' && uiState === 'populated' && viewMode === 'integrated') {
      void openSampleWorkspace()
    }
  }, [uiState, booted, viewMode, openSampleWorkspace, phase])

  const onThemeChange = (theme: ThemePreference) => {
    setThemePreference(theme)
    const resolved = resolveTheme(theme)
    applyThemeToDocument(resolved)
    setResolvedTheme(resolved)
  }

  return (
    <div className={styles.root} data-sandbox-app="">
      <SandboxControlBar
        collapsed={collapsed}
        onCollapsedChange={setCollapsed}
        viewMode={viewMode}
        onViewModeChange={setViewMode}
        activeModule={activeModule}
        onActiveModuleChange={setActiveModule}
        uiState={uiState}
        onUiStateChange={setUiState}
        theme={themePreference}
        onThemeChange={onThemeChange}
      />
      <div className={styles.body}>
        {viewMode === 'integrated' ? <App /> : <ModuleShowcase moduleId={activeModule} uiState={uiState} />}
      </div>
    </div>
  )
}
